"""Lightweight background job queue for heavy/long-running tasks.

Executes jobs on a bounded worker thread pool so API requests return immediately
with 202 Accepted and a pollable job_id. Job metadata is stored in Redis when
REDIS_URL is configured (enabling horizontal scaling across API replicas) or in
a bounded in-memory dict for single-instance local development.
"""

import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Optional

from backend.infra import CacheBackend

logger = logging.getLogger("farmer_advisor.jobs")

_JOB_TTL_SECONDS = 3600
_job_store = CacheBackend(namespace="fsa:jobs", max_items=500)
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="fsa-job")
_lock = threading.Lock()


def enqueue_job(job_type: str, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Dict[str, Any]:
    """Enqueue a callable for background execution and return the initial job record."""
    job_id = uuid.uuid4().hex
    now = datetime.now(timezone.utc).isoformat()
    record: Dict[str, Any] = {
        "job_id": job_id,
        "job_type": job_type,
        "status": "queued",
        "created_at": now,
        "started_at": None,
        "finished_at": None,
        "result": None,
        "error": None,
    }
    _job_store.set_json(job_id, record, ttl_seconds=_JOB_TTL_SECONDS)

    def _run():
        started = datetime.now(timezone.utc).isoformat()
        t0 = time.monotonic()
        running = dict(record, status="running", started_at=started)
        _job_store.set_json(job_id, running, ttl_seconds=_JOB_TTL_SECONDS)
        try:
            res = fn(*args, **kwargs)
            finished = datetime.now(timezone.utc).isoformat()
            done = dict(
                running,
                status="completed",
                finished_at=finished,
                duration_ms=round((time.monotonic() - t0) * 1000, 1),
                result=res,
            )
            _job_store.set_json(job_id, done, ttl_seconds=_JOB_TTL_SECONDS)
            logger.info(f"Background job {job_id} ({job_type}) completed in {done['duration_ms']}ms")
        except Exception as exc:
            finished = datetime.now(timezone.utc).isoformat()
            failed = dict(
                running,
                status="failed",
                finished_at=finished,
                duration_ms=round((time.monotonic() - t0) * 1000, 1),
                error=str(exc),
            )
            _job_store.set_json(job_id, failed, ttl_seconds=_JOB_TTL_SECONDS)
            logger.error(f"Background job {job_id} ({job_type}) failed: {exc}")

    _executor.submit(_run)
    return record


def get_job(job_id: str) -> Optional[Dict[str, Any]]:
    """Fetch the current status/result of a background job by ID."""
    if not job_id or len(job_id) > 64:
        return None
    return _job_store.get_json(job_id)
