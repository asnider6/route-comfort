import json, sys, time, urllib.request, urllib.parse, urllib.error, os
UA = "route-comfort-research/0.1 (open-source sailing tool)"
API = "https://en.wikipedia.org/w/api.php"
out = sys.argv[1]
def get(params, tries=6):
  for k in range(tries):
    try:
      return _get(params)
    except urllib.error.HTTPError as e:
      if e.code != 429: raise
      wait = int(e.headers.get("Retry-After") or 10*(k+1)); print("429, waiting", wait, flush=True); time.sleep(wait)
  raise SystemExit("gave up")
def _get(params):
    url = API + "?" + urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)
titles, cont = [], {}
while True:
    d = get({"action": "query", "list": "embeddedin", "eititle": "Template:Infobox sailboat specifications", "eilimit": "500", "einamespace": "0", **cont})
    titles += [p["title"] for p in d["query"]["embeddedin"]]
    if "continue" not in d: break
    cont = {"eicontinue": d["continue"]["eicontinue"]}
    time.sleep(1)
print("titles", len(titles))
pages = []
for i in range(0, len(titles), 50):
    d = get({"action": "query", "prop": "revisions", "rvprop": "content|ids", "rvslots": "main", "titles": "|".join(titles[i:i+50])})
    for p in d["query"]["pages"]:
        rev = p.get("revisions", [{}])[0]
        pages.append({"title": p["title"], "revid": rev.get("revid"), "text": rev.get("slots", {}).get("main", {}).get("content", "")})
    time.sleep(4)
json.dump(pages, open(out, "w"))
print("pages", len(pages))
