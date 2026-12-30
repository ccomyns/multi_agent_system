"""Immutable transfer objects. Only the publisher writes Parquet."""

import json
import os
import tempfile
from pathlib import Path

from .contracts import digest, path

MIB = 1024**2
LIMIT = 32 * MIB


def checked(ref, data):
    if len(data) > LIMIT or len(data) != ref["size"] or digest(data) != ref["sha256"]:
        raise ValueError("Object changed or exceeds limit")
    return data


def reference(key, data, version):
    return {"key": key, "sha256": digest(data), "size": len(data), "version": version}


class Disk:
    def __init__(self, root):
        self.root = Path(root)

    def get(self, ref):
        return checked(ref, (self.root / path(ref["key"])).read_bytes())

    def head(self, key):
        data = (self.root / path(key)).read_bytes()
        return reference(key, data, digest(data))

    def put(self, key, data):
        f = self.root / path(key)
        if len(data) > LIMIT:
            raise ValueError("Oversized object")
        f.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=f.parent) as tmp:
            tmp.write(data)
            tmp.flush()
            try:
                os.link(tmp.name, f)
            except FileExistsError:
                if f.read_bytes() != data:
                    raise ValueError("Immutable object collision")
        return reference(key, data, digest(data))


class S3:
    def __init__(self, client, bucket, root):
        self.client, self.bucket, self.root = client, bucket, path(root) + "/"

    def args(self, key):
        return {"Bucket": self.bucket, "Key": self.root + path(key)}

    def get(self, ref):
        if ref["version"] in ("", "null"):
            raise ValueError("Version required")
        obj = self.client.get_object(**self.args(ref["key"]), VersionId=ref["version"])
        with obj["Body"] as body:
            return checked(ref, body.read(LIMIT + 1))

    def head(self, key):
        obj = self.client.head_object(**self.args(key))
        if obj["ContentLength"] > LIMIT:
            raise ValueError("Upload too large")
        v = obj["VersionId"]
        with self.client.get_object(**self.args(key), VersionId=v)["Body"] as body:
            return reference(key, body.read(LIMIT + 1), v)

    def put(self, key, data):
        from botocore.exceptions import ClientError

        if len(data) > LIMIT:
            raise ValueError("Oversized object")
        try:
            obj = self.client.put_object(**self.args(key), Body=data, IfNoneMatch="*")
            return reference(key, data, obj["VersionId"])
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 412:
                raise
            ref = self.head(key)
            checked(ref, data)
            return ref

    def authorize(self, items, key):
        sign = self.client.generate_presigned_url
        inputs = [
            {
                "ref": i,
                "url": sign(
                    "get_object",
                    Params=dict(**self.args(i["key"]), VersionId=i["version"]),
                    ExpiresIn=180,
                ),
            }
            for i in items
        ]
        return {
            "inputs": inputs,
            "upload": sign(
                "put_object",
                Params=dict(**self.args(key), IfNoneMatch="*"),
                ExpiresIn=180,
            ),
        }


def parquet(rows):
    import pyarrow as pa
    import pyarrow.parquet as pq

    # Nested evidence, tables and evolving extraction schemas have explicit JSON columns.
    names = sorted(rows[0])
    columns = {k: [r[k] for r in rows] for k in names}
    nested = [
        k for k, v in columns.items() if any(isinstance(x, (dict, list)) for x in v)
    ]
    for k in nested:
        columns[k] = [
            json.dumps(x, sort_keys=True, ensure_ascii=False) for x in columns[k]
        ]
    table = pa.table(columns).replace_schema_metadata(
        {"json_columns": json.dumps(nested)}
    )
    out = pa.BufferOutputStream()
    pq.write_table(table, out, compression="zstd", row_group_size=1024)
    data = out.getvalue().to_pybytes()
    if read_rows(data) != rows:
        raise ValueError("Parquet verification failed")
    return data


def read_rows(data):
    import pyarrow as pa
    import pyarrow.parquet as pq

    table = pq.ParquetFile(pa.BufferReader(data)).read(use_threads=False)
    nested = json.loads(table.schema.metadata[b"json_columns"])
    for_rows = table.to_pylist()
    for r in for_rows:
        for k in nested:
            r[k] = json.loads(r[k])
    return for_rows
