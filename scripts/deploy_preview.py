#!/usr/bin/env python3
"""Deploy preview console: static assets + tiny proxy worker forwarding
/api and /v1 to production api.hosters.club. Auth via custom.cloudflare-api
surrogate; no secret printed or stored."""
import base64, hashlib, json, os, sys, urllib.request, uuid
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response
ACCOUNT = "c29cea07f556929b07b9c9d5fe72e742"; SCRIPT = "one-api-preview"
API = "https://api.cloudflare.com/client/v4"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIENT = os.path.join(REPO, "public")
PROXY = b"""
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1')) {
      const target = 'https://api.hosters.club' + url.pathname + url.search;
      return fetch(target, request);
    }
    return env.ASSETS.fetch(request);
  }
};
"""
CT = {".js":"text/javascript",".css":"text/css",".html":"text/html",".json":"application/json",
      ".png":"image/png",".svg":"image/svg+xml",".ico":"image/x-icon",".woff2":"font/woff2",".txt":"text/plain"}
class NR(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a): raise RuntimeError("redirect refused")
def cf(method,path,body=None,ctype="application/json"):
    data = body if isinstance(body,bytes) else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(API+path,data=data,headers={"Content-Type":ctype} if data else {},method=method)
    add_surrogate_to_request(req,"custom.cloudflare-api",allowed_hosts=["api.cloudflare.com"])
    with urllib.request.build_opener(NR()).open(req,timeout=120) as r: return read_json_response(r)
def raw(method,url,headers,body):
    req = urllib.request.Request(url,data=body,headers=headers,method=method)
    with urllib.request.build_opener(NR()).open(req,timeout=120) as r: return read_json_response(r)
def check(resp,what):
    if not resp.get("success"): raise RuntimeError(f"{what}: {json.dumps(resp)[:600]}")
    return resp.get("result",resp)
def multipart(parts):
    b = "----cf"+uuid.uuid4().hex; out = bytearray()
    for name,fn,ct,data in parts:
        out += f"--{b}\r\nContent-Disposition: form-data; name=\"{name}\"".encode()
        if fn: out += f'; filename="{fn}"'.encode()
        out += f"\r\nContent-Type: {ct}\r\n\r\n".encode()+data+b"\r\n"
    out += f"--{b}--\r\n".encode(); return bytes(out), "multipart/form-data; boundary="+b
manifest={}; by={}
for root,_,files in os.walk(CLIENT):
    for n in files:
        if n==".assetsignore": continue
        path=os.path.join(root,n); rel=os.path.relpath(path,CLIENT).replace(os.sep,"/")
        data=open(path,"rb").read(); h=hashlib.md5(data).hexdigest()
        manifest["/"+rel]={"hash":h,"size":len(data)}; by[h]=path
session=check(cf("POST",f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}/assets-upload-session",{"manifest":manifest}),"session")
jwt=session.get("jwt"); completion=jwt
buckets=session.get("buckets") or []
for bucket in buckets:
    parts=[]
    for h in bucket:
        ext=os.path.splitext(by[h])[1]
        parts.append((h,h,CT.get(ext,"application/null"),base64.b64encode(open(by[h],"rb").read())))
    body,ct=multipart(parts)
    res=raw("POST",f"{API}/accounts/{ACCOUNT}/workers/assets/upload?base64=true",
            {"Authorization":"Bearer "+jwt,"Content-Type":ct},body)
    check(res,"asset upload")
    if res.get("result",{}).get("jwt"): completion=res["result"]["jwt"]
metadata={"main_module":"index.js","compatibility_date":"2025-04-28",
  "bindings":[{"type":"assets","name":"ASSETS"}],
  "assets":{"jwt":completion,"config":{"not_found_handling":"single-page-application","run_worker_first":True}}}
body,ct=multipart([("metadata",None,"application/json",json.dumps(metadata).encode()),
                   ("index.js","index.js","application/javascript+module",PROXY)])
put=check(cf("PUT",f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}",body,ct),"put worker")
print("preview deployed",put.get("modified_on"))
