"""Serviço HTTP do scraper — rode com: uvicorn main:app --host 0.0.0.0 --port 8765"""
import os
import threading
import time
import uuid

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from maps_scraper import MAX_RESULTS, scrape_google_maps

VERSION = "2.1.0"
JOB_TTL_SECONDS = 30 * 60
TIME_BUDGET_SECONDS = 150

app = FastAPI(title="VESK Maps Scraper", version=VERSION)

_jobs: dict[str, dict] = {}
_jobs_lock = threading.Lock()
# Cada busca abre um Chromium: no plano gratuito (512 MB) só cabe uma por vez, as demais esperam na fila.
_slots = threading.Semaphore(max(1, int(os.environ.get("MAX_CONCURRENT", "1"))))


def require_token(x_scraper_token: str = Header(default="")) -> None:
    """Se SCRAPER_TOKEN estiver definido, só quem conhece o token usa o serviço."""
    expected = os.environ.get("SCRAPER_TOKEN", "")
    if expected and x_scraper_token != expected:
        raise HTTPException(status_code=401, detail="Token do scraper inválido")


class SearchBody(BaseModel):
    query: str
    limit: int = Field(default=10, ge=1, le=MAX_RESULTS)
    headless: bool = True
    onlyWithPhone: bool = False
    filters: dict = Field(default_factory=dict)
    exclude: dict = Field(default_factory=dict)


def _search(body: SearchBody, on_progress=None, should_stop=None) -> dict:
    stats: dict = {}
    results = scrape_google_maps(
        query=body.query,
        limit=body.limit,
        headless=True,
        only_with_phone=body.onlyWithPhone,
        time_budget_seconds=TIME_BUDGET_SECONDS,
        filters=body.filters,
        exclude=body.exclude,
        on_progress=on_progress,
        should_stop=should_stop,
        stats=stats,
    )
    return {
        "query": body.query.strip(),
        "total": len(results),
        "results": results,
        "stats": stats,
        "source": "python-playwright",
    }


def _update(job_id: str, payload: dict) -> None:
    with _jobs_lock:
        if job_id in _jobs:
            _jobs[job_id].update(payload)


def _cancelled(job_id: str) -> bool:
    with _jobs_lock:
        return bool(_jobs.get(job_id, {}).get("cancelled"))


def _run_job(job_id: str, body: SearchBody) -> None:
    with _slots:
        if _cancelled(job_id):
            _update(job_id, {"status": "done", "results": [], "found": 0})
            return
        _update(job_id, {"queued": False})
        try:
            data = _search(
                body,
                on_progress=lambda found, stats: _update(job_id, {"found": len(found), "results": found, "stats": stats}),
                should_stop=lambda: _cancelled(job_id),
            )
            _update(job_id, {**data, "status": "done", "found": data["total"]})
        except Exception as exc:
            _update(job_id, {"status": "error", "message": str(exc)})


def _drop_old_jobs() -> None:
    limit = time.time() - JOB_TTL_SECONDS
    for job_id in [k for k, v in _jobs.items() if v.get("createdAt", 0) < limit]:
        del _jobs[job_id]


@app.get("/health")
def health():
    return {"ok": True, "engine": "python-playwright", "version": VERSION}


@app.post("/search/async", dependencies=[Depends(require_token)])
def search_async(body: SearchBody):
    job_id = str(uuid.uuid4())
    with _jobs_lock:
        _drop_old_jobs()
        _jobs[job_id] = {"status": "running", "queued": True, "found": 0, "createdAt": time.time()}
    threading.Thread(target=_run_job, args=(job_id, body), daemon=True).start()
    return {"jobId": job_id, "status": "running", "version": VERSION}


@app.get("/search/status/{job_id}", dependencies=[Depends(require_token)])
def search_status(job_id: str):
    with _jobs_lock:
        job = dict(_jobs.get(job_id) or {})
    if not job:
        raise HTTPException(status_code=404, detail="Busca expirada ou o serviço reiniciou. Rode a busca novamente.")
    return job


@app.post("/search/cancel/{job_id}", dependencies=[Depends(require_token)])
def search_cancel(job_id: str):
    """Encerra a busca e libera a vez: o que já foi encontrado continua disponível no status."""
    _update(job_id, {"cancelled": True})
    return {"ok": True}


@app.post("/search", dependencies=[Depends(require_token)])
def search(body: SearchBody):
    with _slots:
        return _search(body)
