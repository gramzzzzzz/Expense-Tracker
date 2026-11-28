"""ASGI entry: uvicorn app.main:app"""
from app.api.main import create_app
from app.config import load_config

app = create_app(load_config())
