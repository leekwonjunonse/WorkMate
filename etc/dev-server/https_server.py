import http.server, ssl, sys, os

port = int(sys.argv[1]) if len(sys.argv) > 1 else 5501
webroot = sys.argv[2] if len(sys.argv) > 2 else "."
certdir = os.path.dirname(os.path.abspath(__file__))

os.chdir(webroot)


# SimpleHTTPRequestHandler.guess_type()은 확장자가 이 표에 없으면 표준
# mimetypes.guess_type()으로 넘어가는데, Windows에서는 그게 레지스트리
# (HKEY_CLASSES_ROOT\<확장자>\Content Type)를 함께 참조한다 - PC마다
# .svg/.woff2/.mjs 확장자가 레지스트리에 등록돼 있지 않거나 다른 값으로
# 등록돼 있으면 Content-Type이 틀리게 나간다(흔히 application/octet-stream).
# Chrome은 <img>에서 이런 잘못된 Content-Type도 내용 스니핑으로 웬만하면
# 그냥 그려주지만, Edge는 더 엄격하게 굴어서 같은 서버·같은 파일인데도
# 이미지가 깨져 보이는 경우가 실제로 있었다(2026-08-12, 탭 아이콘/CI
# 로고 등 icons/*.svg + header-logo-sejong.png가 Edge에서만 깨짐 - Mac
# 개발 환경엔 이 레지스트리 자체가 없어서 재현이 안 됐음). 아래 표로
# 레지스트리 상태와 무관하게 항상 올바른 값을 강제한다.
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


# ThreadingHTTPServer: 기본 HTTPServer는 한 번에 연결 하나만 처리해서,
# 클라이언트(특히 iOS Safari)가 커넥션을 오래 물고 있으면 새 접속이 전부 막힘.
httpd = http.server.ThreadingHTTPServer(("0.0.0.0", port), Handler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(certfile=os.path.join(certdir, "cert.pem"), keyfile=os.path.join(certdir, "key.pem"))
httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
print(f"HTTPS serving {webroot} on 0.0.0.0:{port} (threaded)")
httpd.serve_forever()
