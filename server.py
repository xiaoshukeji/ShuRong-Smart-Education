"""树融智慧教育本地服务端。

职责：
1) 托管 web/ 前端静态页面。
2) 提供名单、配置、天气等 API。
3) 在网页调试模式下可自动打开浏览器。
"""

import gzip
import json
import shutil
import sys
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_NAME = "树融智慧教育"
WEATHER_PUBLIC_ID = "CFB4P3R96K"
WEATHER_API_KEY = "fd9ca5faf75d4502987f24a93ce9c33a"
DEFAULT_CITY = "包头"
IP_GEO_ENDPOINTS = (
    "https://ipapi.co/json/",
    "https://ipwho.is/",
)

IS_FROZEN = getattr(sys, "frozen", False)
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
APP_DIR = Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parent
WEB_DIR = BUNDLE_DIR / "web"
NAMES_FILE = APP_DIR / "人名.txt"
BUNDLED_NAMES_FILE = BUNDLE_DIR / "人名.txt"
HOST = "127.0.0.1"
PORT_CANDIDATES = [8090, 8091, 8092, 8093, 8094]


# 保证名单文件可在打包运行和源码运行两种模式下都能访问到。
def ensure_names_file() -> None:
    if NAMES_FILE.exists():
        return
    if not BUNDLED_NAMES_FILE.exists():
        return
    try:
        shutil.copyfile(BUNDLED_NAMES_FILE, NAMES_FILE)
    except OSError:
        # Keep graceful fallback: read_names will raise if file remains unavailable.
        pass


# 按行读取学生名单，一行一个姓名。
def read_names() -> list[str]:
    ensure_names_file()
    source_file = NAMES_FILE if NAMES_FILE.exists() else BUNDLED_NAMES_FILE
    if not source_file.exists():
        raise FileNotFoundError(f"未找到名单文件: {NAMES_FILE}")

    try:
        content = source_file.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        content = source_file.read_text(encoding="gbk")

    names = [line.strip() for line in content.splitlines() if line.strip()]
    if not names:
        raise ValueError("名单文件为空，请在 人名.txt 中每行填写一个姓名")
    return names


# 带 gzip 兼容的通用 GET JSON 请求。
def http_get_json(url: str) -> dict:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "ShuRong-Smart-Education/2.0",
            "Accept-Encoding": "gzip",
        },
        method="GET",
    )

    with urllib.request.urlopen(request, timeout=12) as response:
        raw = response.read()
        content_encoding = response.headers.get("Content-Encoding", "").lower()
        if content_encoding == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        text = raw.decode("utf-8")
        return json.loads(text)


# 将和风天气 ISO 时间标准化为本地可读格式。
def format_qweather_time(raw: str) -> str:
    if not raw:
        return "-"
    try:
        normalized = raw.replace("Z", "+00:00")
        dt = datetime.fromisoformat(normalized)
        return dt.astimezone().strftime("%Y-%m-%d %H:%M:%S")
    except ValueError:
        return raw


def parse_float(value: object) -> float | None:
    try:
        if value is None or value == "":
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


# 公网 IP 定位（优先 ipapi，失败后会自动回退）。
def locate_from_ipapi() -> dict:
    payload = http_get_json(IP_GEO_ENDPOINTS[0])
    city = str(payload.get("city") or "").strip()
    if not city:
        raise RuntimeError("ipapi 未返回城市信息")
    return {
        "city": city,
        "district": str(payload.get("region") or "").strip(),
        "province": str(payload.get("region") or "").strip(),
        "country": str(payload.get("country_name") or "").strip(),
        "longitude": parse_float(payload.get("longitude")),
        "latitude": parse_float(payload.get("latitude")),
        "source": "ipapi.co",
    }


# 第二定位源，作为 ipapi 的兜底。
def locate_from_ipwhois() -> dict:
    payload = http_get_json(IP_GEO_ENDPOINTS[1])
    if payload.get("success") is False:
        raise RuntimeError("ipwho.is 定位失败")
    city = str(payload.get("city") or "").strip()
    if not city:
        raise RuntimeError("ipwho.is 未返回城市信息")
    return {
        "city": city,
        "district": str(payload.get("region") or "").strip(),
        "province": str(payload.get("region") or "").strip(),
        "country": str(payload.get("country") or "").strip(),
        "longitude": parse_float(payload.get("longitude")),
        "latitude": parse_float(payload.get("latitude")),
        "source": "ipwho.is",
    }


# 聚合定位：任一来源成功即返回，否则回退默认城市。
def detect_current_location() -> dict:
    locators = (locate_from_ipapi, locate_from_ipwhois)
    for locate in locators:
        try:
            result = locate()
            if result.get("city"):
                return result
        except Exception:
            continue
    return {
        "city": DEFAULT_CITY,
        "district": "",
        "province": "",
        "country": "中国",
        "longitude": None,
        "latitude": None,
        "source": "fallback",
    }


# 用地理信息转换和风天气 location id。
def lookup_qweather_location(city: str, longitude: float | None, latitude: float | None) -> dict:
    query_candidates: list[str] = []
    if longitude is not None and latitude is not None:
        query_candidates.append(f"{longitude:.6f},{latitude:.6f}")
    if city:
        query_candidates.append(city)
    if DEFAULT_CITY not in query_candidates:
        query_candidates.append(DEFAULT_CITY)

    for query in query_candidates:
        geo_url = (
            "https://geoapi.qweather.com/v2/city/lookup"
            f"?location={urllib.parse.quote(query)}&number=1&key={WEATHER_API_KEY}"
        )
        geo_data = http_get_json(geo_url)
        if geo_data.get("code") == "200" and geo_data.get("location"):
            return geo_data["location"][0]
    raise RuntimeError("定位成功，但城市解析失败")


# 当前位置天气：定位 -> 城市解析 -> 实时天气。
def fetch_weather_for_current_location() -> dict:
    detected = detect_current_location()
    location = lookup_qweather_location(
        city=str(detected.get("city") or ""),
        longitude=parse_float(detected.get("longitude")),
        latitude=parse_float(detected.get("latitude")),
    )
    location_id = location["id"]

    weather_url = (
        "https://devapi.qweather.com/v7/weather/now"
        f"?location={location_id}&key={WEATHER_API_KEY}"
    )
    weather_data = http_get_json(weather_url)

    if weather_data.get("code") != "200":
        raise RuntimeError(f"天气查询失败，返回码: {weather_data.get('code')}")

    now = weather_data.get("now", {})
    return {
        "city": location.get("name", detected.get("city", DEFAULT_CITY)),
        "district": location.get("adm2", ""),
        "province": location.get("adm1", ""),
        "condition": now.get("text", "-"),
        "temp": now.get("temp", "-"),
        "feelsLike": now.get("feelsLike", "-"),
        "humidity": now.get("humidity", "-"),
        "windDir": now.get("windDir", "-"),
        "windScale": now.get("windScale", "-"),
        "precip": now.get("precip", "-"),
        "pressure": now.get("pressure", "-"),
        "visibility": now.get("vis", "-"),
        "obsTime": format_qweather_time(now.get("obsTime", "")),
        "updateTime": format_qweather_time(weather_data.get("updateTime", "")),
        "locateSource": detected.get("source", "unknown"),
    }


class AppRequestHandler(SimpleHTTPRequestHandler):
    # 静态资源根目录固定为打包目录中的 web。
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    # 统一路由分发：API 与静态页面。
    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)

        if parsed.path == "/api/config":
            self.handle_config()
            return
        if parsed.path == "/api/names":
            self.handle_names()
            return
        if parsed.path == "/api/weather":
            self.handle_weather()
            return

        if parsed.path == "/":
            self.path = "/index.html"

        super().do_GET()

    # API 与静态资源都禁用缓存，保证课堂场景实时刷新。
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    # 输出简洁访问日志，便于排障。
    def log_message(self, fmt: str, *args) -> None:
        print(f"[HTTP] {self.address_string()} - {fmt % args}")

    # 前端启动配置（应用名、默认城市、天气凭据展示 id）。
    def handle_config(self) -> None:
        self.send_json(
            {
                "ok": True,
                "data": {
                    "appName": APP_NAME,
                    "defaultCity": DEFAULT_CITY,
                    "weatherPublicId": WEATHER_PUBLIC_ID,
                },
            }
        )

    # 名单读取 API。
    def handle_names(self) -> None:
        try:
            names = read_names()
            self.send_json({"ok": True, "data": {"names": names}})
        except Exception as exc:
            self.send_json({"ok": False, "error": str(exc)}, status=500)

    # 天气查询 API（自动定位）。
    def handle_weather(self) -> None:
        try:
            weather = fetch_weather_for_current_location()
            self.send_json({"ok": True, "data": weather})
        except Exception as exc:
            self.send_json({"ok": False, "error": str(exc)}, status=502)

    # 统一 JSON 响应。
    def send_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


# 从候选端口中选择可用端口启动服务。
def start_server() -> tuple[ThreadingHTTPServer, str]:
    if not WEB_DIR.exists():
        raise FileNotFoundError(f"未找到前端目录: {WEB_DIR}")

    for port in PORT_CANDIDATES:
        try:
            server = ThreadingHTTPServer((HOST, port), AppRequestHandler)
            return server, f"http://{HOST}:{port}"
        except OSError:
            continue
    raise RuntimeError("没有可用端口（尝试了 8090-8094）")


# 程序入口：启动服务并尝试自动打开浏览器。
def main() -> None:
    server, url = start_server()
    print(f"{APP_NAME} 已启动: {url}")
    print("按 Ctrl+C 退出")

    try:
        webbrowser.open(url)
    except Exception:
        pass

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭服务...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
