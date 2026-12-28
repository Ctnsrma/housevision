# Build from the repo root:  docker build -f services/ai-svc/Dockerfile -t housevision/ai-svc .
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_DEFAULT_TIMEOUT=120 PIP_RETRIES=10
WORKDIR /app/services/ai-svc
COPY services/ai-svc/requirements.lock .
RUN pip install -r requirements.lock
# The command and layout schemas are the contract the assistant's proposals are checked against.
COPY packages/contracts/schemas /app/packages/contracts/schemas
COPY services/ai-svc/migrations migrations
COPY services/ai-svc/seed seed
COPY services/ai-svc/src src
RUN useradd --system --uid 10001 app
USER app
WORKDIR /app/services/ai-svc/src
ENV PORT=4012 CONTRACTS_DIR=/app/packages/contracts
EXPOSE 4012
HEALTHCHECK --interval=15s --timeout=3s CMD python -c "import urllib.request,os; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/healthz', timeout=2)" || exit 1
CMD ["python", "-m", "ai_svc.main"]
