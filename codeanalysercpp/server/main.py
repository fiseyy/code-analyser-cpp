"""HTTP-точка входа локального сервера анализа.

Слушает loopback, аутентификации нет by design: сервер предназначен только
для локального расширения VS Code. Не выставляйте его на 0.0.0.0 без
добавления авторизации — любой в сети сможет присылать код на разбор.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from aiohttp import web

from app.config import HOST, MAX_CODE_BYTES, PORT, SUPPORTED_LANGUAGES
from app.service import AnalysisService

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("codeanalysercpp")

SERVICE_KEY = web.AppKey("service", AnalysisService)

routes = web.RouteTableDef()


@routes.post("/analyze")
async def handle_analyze(request: web.Request) -> web.Response:
    """Принимает код от расширения VS Code и возвращает замечания."""
    try:
        payload: dict[str, Any] = await request.json()
    except json.JSONDecodeError:
        return web.json_response({"error": "Invalid JSON body"}, status=400)

    if not isinstance(payload, dict):
        return web.json_response({"error": "Body must be a JSON object"}, status=400)

    code = payload.get("code", "")
    file_path = payload.get("filePath", "")
    language_id = payload.get("languageId", "")

    if not isinstance(code, str):
        return web.json_response({"error": "Field 'code' must be a string"}, status=400)

    if len(code.encode("utf-8")) > MAX_CODE_BYTES:
        return web.json_response(
            {"error": f"Code exceeds limit of {MAX_CODE_BYTES} bytes"},
            status=413,
        )

    if language_id and language_id not in SUPPORTED_LANGUAGES:
        # Возвращаем пустой результат вместо ошибки: расширение может слать
        # любой открытый файл, и это не повод показывать пользователю сбой.
        return web.json_response({"findings": [], "functions": [], "summary": {}})

    service: AnalysisService = request.app[SERVICE_KEY]

    try:
        result = service.analyze(code, file_path=file_path, language_id=language_id)
    except Exception:
        logger.exception("Analysis failed")
        return web.json_response({"error": "Internal analysis error"}, status=500)

    return web.json_response(result.to_dict())


@routes.get("/health")
async def handle_health(request: web.Request) -> web.Response:
    """Проверка доступности сервера."""
    service: AnalysisService = request.app[SERVICE_KEY]
    return web.json_response({"status": "ok", "predictor": service.predictor_name})


def create_app() -> web.Application:
    app = web.Application()
    app[SERVICE_KEY] = AnalysisService()
    app.add_routes(routes)
    return app


def main() -> None:
    app = create_app()
    logger.info("Predictor: %s", app[SERVICE_KEY].predictor_name)
    web.run_app(app, host=HOST, port=PORT)


if __name__ == "__main__":
    main()
