"""桌面应用入口：以内嵌窗口运行前端，不依赖外部浏览器。"""

from __future__ import annotations

import threading

import webview

from server import APP_NAME, start_server


def main() -> None:
    server, url = start_server()
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    try:
        webview.create_window(
            title=APP_NAME,
            url=url,
            width=1420,
            height=920,
            min_size=(1120, 720),
            resizable=True,
        )
        webview.start()
    finally:
        server.shutdown()
        server.server_close()
        server_thread.join(timeout=1)


if __name__ == "__main__":
    main()
