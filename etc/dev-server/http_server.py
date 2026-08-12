import http.server, sys, os

port = int(sys.argv[1]) if len(sys.argv) > 1 else 5500
webroot = sys.argv[2] if len(sys.argv) > 2 else "."
bind = sys.argv[3] if len(sys.argv) > 3 else "0.0.0.0"

os.chdir(webroot)


# https_server.py와 동일한 이유로 MIME 타입을 명시 고정한다 - Windows에서
# Python의 mimetypes.guess_type()은 레지스트리(HKEY_CLASSES_ROOT)를 참조하는데,
# PC마다 .svg/.woff2/.mjs 확장자 등록 상태가 달라 Content-Type이 틀리게 나갈
# 수 있다(자세한 배경은 https_server.py의 주석 참고).
class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.svg': 'image/svg+xml',
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.mjs': 'text/javascript',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png',
        '.html': 'text/html',
        '.ico': 'image/x-icon',
    }


httpd = http.server.ThreadingHTTPServer((bind, port), Handler)
print(f"HTTP serving {webroot} on {bind}:{port} (threaded)")
httpd.serve_forever()
