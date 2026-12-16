from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .db import check_db, pool
from .routers import (admin, announcements, auth, coins, courses, enrollments, feedback, line, notifications, password_reset, practice, questions, quiz, stats, studios, teach,
                      peer, video_batches, videos, world, youtube)


@asynccontextmanager
async def lifespan(app: FastAPI):
    pool.open(wait=False)
    yield
    pool.close()


app = FastAPI(title="FocusFlow API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(password_reset.router)
app.include_router(courses.router)
app.include_router(studios.router)
app.include_router(enrollments.router)
app.include_router(videos.router)
app.include_router(video_batches.router)
app.include_router(questions.router)
app.include_router(line.router)
app.include_router(youtube.router)
app.include_router(notifications.router)
app.include_router(announcements.router)
app.include_router(stats.router)
app.include_router(teach.router)
app.include_router(coins.router)
app.include_router(peer.router)
app.include_router(practice.router)
app.include_router(quiz.router)
app.include_router(world.router)
app.include_router(admin.router)
app.include_router(feedback.router)
app.include_router(feedback.admin_router)


@app.get("/api/health")
def health():
    """服務狀態：資料庫連不上時回報 degraded，不假裝成功。"""
    db_ok = check_db()
    return {"status": "ok" if db_ok else "degraded", "database": "up" if db_ok else "down"}
