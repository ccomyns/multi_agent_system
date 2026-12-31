FROM python:3.11-slim AS cpu
ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 ARROW_NUM_THREADS=1
WORKDIR /app
COPY cleaner/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY cleaner /app/cleaner
USER 65534:65534
ENTRYPOINT ["python","-m","cleaner.worker"]

FROM public.ecr.aws/lambda/python:3.12 AS recovery
COPY cleaner/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY cleaner ${LAMBDA_TASK_ROOT}/cleaner
CMD ["cleaner.runtime.handler"]
