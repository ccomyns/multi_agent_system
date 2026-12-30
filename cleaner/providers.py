"""Provider adapters. No provider-side retries on ambiguous creates."""

import logging
import os
import re
import secrets

import httpx

from .contracts import Response, digest


class Capacity(Exception):
    pass


class Rejected(Exception):
    pass


def pinned(image):
    if not re.fullmatch(r"[\w.:/-]+@sha256:[a-f0-9]{64}", image):
        raise ValueError("Pin image digest")
    return image


def tokenizer(profile):
    from transformers import AutoTokenizer

    if not all(
        re.fullmatch("[0-9a-f]{40}", profile[k]) for k in ("revision", "tokenizer")
    ):
        raise ValueError("Pin model commit")
    t = AutoTokenizer.from_pretrained(
        profile["model"],
        revision=profile["tokenizer"],
        local_files_only=True,
        trust_remote_code=False,
    )
    return lambda m: len(
        t.apply_chat_template(m, tokenize=True, add_generation_prompt=True)
    )


class VLLM:
    def __init__(self, profile):
        import torch
        from vllm import LLM, SamplingParams
        from vllm.sampling_params import StructuredOutputsParams

        if (
            torch.cuda.get_device_properties(0).total_memory
            < profile["min_gib"] * 1024**3
        ):
            raise ValueError("GPU memory")
        self.model = LLM(
            model=profile["model"],
            revision=profile["revision"],
            tokenizer_revision=profile["tokenizer"],
            dtype=profile["precision"],
            max_model_len=profile["context"],
            trust_remote_code=False,
            disable_log_stats=True,
        )
        self.params = SamplingParams(
            temperature=0,
            max_tokens=profile["output"],
            structured_outputs=StructuredOutputsParams(
                json=Response.model_json_schema()
            ),
        )

    def __call__(self, req):
        (ans,) = self.model.chat(
            req["messages"], sampling_params=self.params, use_tqdm=False
        )
        item = ans.outputs[0]
        return (
            Response.model_validate_json(item.text).model_dump(mode="json"),
            [len(ans.prompt_token_ids), len(item.token_ids)],
            item.finish_reason,
        )


class RunPod:
    def __init__(self, token, client=None):
        self.http = client or httpx.Client(
            base_url="https://api.runpod.io/v2/",
            headers={"Authorization": "Bearer " + token},
            timeout=20,
        )

    def find(self, name):
        cursor = None
        while True:
            data = (
                self.http.get("pods", params={"cursor": cursor} if cursor else {})
                .raise_for_status()
                .json()
            )
            for p in data["pods"]:
                if p["name"] == name:
                    return p["id"]
            cursor = data["pagination"]["nextCursor"]
            if not cursor:
                return None

    def launch(self, w, env):
        p = w["spec"]["profile"]
        try:
            stock = self.catalog(p)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403, 422):
                raise Rejected() from exc
            raise Capacity() from exc
        except httpx.TransportError as exc:
            raise Capacity() from exc
        return self.place(stock, w, env, p)

    def catalog(self, p):
        return (
            self.http.get(
                "catalog/gpus",
                params={"include": "AVAILABILITY", "minCudaVersion": p["cuda"]},
            )
            .raise_for_status()
            .json()
        )

    def place(self, stock, w, env, p):
        offers = []
        for g in stock["gpus"]:
            rate = (g.get("price") or {}).get("secure")
            if (
                not rate
                or not g["secure"]
                or g["id"] not in p["cards"]
                or g["memory"] < p["min_gib"]
                or rate + p["storage_hourly"] > float(w["rate"])
            ):
                continue
            for dc in g.get("dataCenters") or []:
                if dc["id"] in p["locations"] and dc["availability"] in (
                    "HIGH",
                    "MEDIUM",
                    "LOW",
                ):
                    offers.append((rate, g["id"], dc["id"]))
        for rate, gpu, dc in sorted(offers)[:3]:
            result = self.http.post(
                "pods",
                json={
                    "name": w["id"],
                    "image": pinned(p["image"]),
                    "gpu": {"id": gpu, "count": 1, "minCudaVersion": p["cuda"]},
                    "cloud": "SECURE",
                    "dataCenterIds": [dc],
                    "disk": p["disk"],
                    "ports": [],
                    "env": env,
                },
            )
            if result.status_code == 400 and re.search(
                "stock|capacity|unavailable|no available", result.text, re.IGNORECASE
            ):
                continue
            if result.status_code == 429:
                raise Capacity()
            if 400 <= result.status_code < 500:
                raise Rejected()
            pod = result.raise_for_status().json()
            if pod.get("cost", rate) + p["storage_hourly"] > float(w["rate"]):
                if self.stop(pod["id"]):
                    raise Rejected()
                raise RuntimeError("Price exceeded after provisioning")
            return pod["id"]
        raise Capacity()

    def alive(self, ext):
        r = self.http.get("pods/" + ext)
        if r.status_code == 404:
            return False
        r.raise_for_status()
        return True

    def stop(self, ext):
        r = self.http.delete("pods/" + ext)
        if r.status_code != 404:
            r.raise_for_status()
        return not self.alive(ext)


class Batch:
    def __init__(self, client, queue, definition, image):
        self.client, self.queue, self.definition, self.image = (
            client,
            queue,
            definition,
            image,
        )

    def launch(self, w, env):
        if pinned(w["spec"]["image"]) != self.image:
            raise Rejected()
        job = self.client.submit_job(
            jobName=w["id"],
            tags={"Cleaner": self.queue.rsplit("/", 1)[-1]},
            jobQueue=self.queue,
            jobDefinition=self.definition,
            retryStrategy={"attempts": 1},
            containerOverrides={
                "environment": [{"name": k, "value": v} for k, v in env.items()]
            },
        )
        return job["jobId"]

    def find(self, name):
        for page in self.client.get_paginator("list_jobs").paginate(
            jobQueue=self.queue, filters=[{"name": "JOB_NAME", "values": [name]}]
        ):
            for item in page["jobSummaryList"]:
                if item["jobName"] == name:
                    return item["jobId"]

    def alive(self, ext):
        jobs = self.client.describe_jobs(jobs=[ext])["jobs"]
        return bool(jobs and jobs[0]["status"] not in ("SUCCEEDED", "FAILED"))

    def stop(self, ext):
        if self.alive(ext):
            self.client.terminate_job(
                jobId=ext, reason="Cleaner allocation expired or drained"
            )
        return not self.alive(ext)


class Cloud:
    def __init__(self, providers, broker, dispatch=False):
        if not broker.startswith("https://"):
            raise ValueError("TLS required")
        self.providers, self.broker, self.dispatch = providers, broker, dispatch

    def reconcile(self, c, reaper_only=False):
        with c.db() as db:
            rows = db.execute("""select w.*,e.spec,e.state as execution_state, w.deadline<=clock_timestamp() as expired,
    w.started<now()-interval '120 seconds' as old,
    coalesce(w.heartbeat,w.started)<now()-interval '10 minutes' as dead
    from worker_allocations w join processing_executions e on e.id=w.execution
    where w.state!='STOPPED' and provider!='local' order by w.deadline""").fetchall()
        for w in rows:
            try:
                self.recover(c, w, reaper_only)
            except Exception as exc:  # noqa: BLE001 - isolate task failures and redact provider details
                logging.getLogger(__name__).error(
                    "Cleaner recovery failure allocation=%s class=%s",
                    w["id"],
                    type(exc).__name__,
                )

    def recover(self, c, w, reaper_only):
        from .queue import ACTIVE, one, transition

        provider = self.providers[w["provider"]]
        wid = w["id"]
        eid = w["execution"]
        ext = w["external_id"]
        drain = w["execution_state"] not in ACTIVE or w["expired"] or w["dead"]
        if w["state"] == "INTENT":
            if drain or reaper_only or not self.dispatch:
                return
            bootstrap = secrets.token_urlsafe(32)
            with c.db() as db:
                if (
                    one(
                        db,
                        "select state from processing_executions where id=%s for update",
                        eid,
                    )["state"]
                    not in ACTIVE
                ):
                    return
                if not db.execute(
                    """update worker_allocations set state='STARTING',started=now(),bootstrap=%s
     where id=%s and state='INTENT' and deadline>now()+interval '60 seconds' returning id""",
                    (digest(bootstrap), wid),
                ).fetchone():
                    return
            try:
                ext = provider.launch(
                    w, {"CLEANER_BROKER": self.broker, "CLEANER_BOOTSTRAP": bootstrap}
                )
            except Capacity:
                with c.db() as db:
                    db.execute(
                        "update worker_allocations set state='CAPACITY_WAIT',bootstrap=null,started=now() where id=%s",
                        (wid,),
                    )
                return
            except Rejected:
                with c.db() as db:
                    if (
                        one(
                            db,
                            "select state from processing_executions where id=%s for update",
                            eid,
                        )["state"]
                        in ACTIVE
                    ):
                        transition(db, eid, "FAILED", "Provider rejected launch")
                    db.execute(
                        "update worker_allocations set state='STOPPED',ended=now(),bootstrap=null where id=%s",
                        (wid,),
                    )
                return
        elif w["state"] == "CAPACITY_WAIT":
            if drain or w["old"]:
                with c.db() as db:
                    db.execute(
                        "update worker_allocations set state=%s,started=null where id=%s and state='CAPACITY_WAIT'",
                        ("STOPPED" if drain else "INTENT", wid),
                    )
            return
        elif not ext:
            ext = provider.find(wid)
            if not ext:
                if w["old"]:
                    logging.getLogger(__name__).error(
                        "Cleaner unknown billing allocation=%s", wid
                    )
                return  # never repeat an ambiguous create
        if not w["external_id"]:
            with c.db() as db:
                db.execute(
                    "update worker_allocations set external_id=%s,state='ACTIVE' where id=%s and state='STARTING'",
                    (ext, wid),
                )
                db.execute(
                    "update outbox set delivered=now() where operation=%s",
                    ("launch/" + wid,),
                )
        if drain:
            if not provider.stop(ext):
                logging.getLogger(__name__).error(
                    "Cleaner cleanup pending allocation=%s", wid
                )
                return
        elif not w["old"] or provider.alive(ext):
            return
        with c.db() as db:
            e = one(
                db, "select * from processing_executions where id=%s for update", eid
            )
            if not db.execute(
                "update worker_allocations set state='STOPPED',ended=now(),session=null,bootstrap=null where id=%s and state!='STOPPED' returning id",
                (wid,),
            ).fetchone():
                return
            if e["state"] in ACTIVE:
                db.execute(
                    "update processing_shards set expiry=now() where worker=%s and state='RUNNING'",
                    (wid,),
                )
                count = one(
                    db,
                    "select count(*) n from worker_allocations where execution=%s",
                    eid,
                )["n"]
                if count >= e["plan"]["workers"] * 3 or w["expired"]:
                    transition(db, eid, "FAILED", "Worker capacity exhausted")
                else:
                    replacement = "cleaner-" + secrets.token_hex(16)
                    db.execute(
                        """insert into worker_allocations(id,execution,provider,deadline,rate,shape)
      select %s,execution,provider,deadline,rate,shape from worker_allocations where id=%s""",
                        (replacement, wid),
                    )
                    from .queue import event

                    event(db, eid, "launch/" + replacement, {"worker": replacement})


def configured_cloud():
    import boto3
    from botocore.config import Config

    providers = {}
    if os.getenv("CLEANER_QUEUE"):
        providers["batch"] = Batch(
            boto3.client("batch", config=Config(retries={"total_max_attempts": 1})),
            os.environ["CLEANER_QUEUE"],
            os.environ["CLEANER_DEFINITION"],
            os.environ["CLEANER_IMAGE"],
        )
    if os.getenv("CLEANER_RUNPOD_SECRET"):
        secret = boto3.client("secretsmanager").get_secret_value(
            SecretId=os.environ["CLEANER_RUNPOD_SECRET"]
        )["SecretString"]
        providers["runpod"] = RunPod(secret)
    return (
        Cloud(
            providers,
            os.environ["CLEANER_BROKER"],
            os.getenv("CLEANER_DISPATCH") == "1",
        )
        if providers
        else None
    )
