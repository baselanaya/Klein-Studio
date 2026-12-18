import json, sys, collections
p = sys.argv[1]
calls = collections.Counter(); errs = []; seq = []; ids = {}
res = None; model = None
for line in open(p):
    try: e = json.loads(line)
    except: continue
    t = e.get("type")
    if t == "system" and e.get("subtype") == "init": model = e.get("model")
    if t == "assistant":
        for c in e["message"].get("content", []):
            if c.get("type") == "tool_use":
                n = c["name"].replace("mcp__klein__", ""); calls[n] += 1; seq.append(n); ids[c["id"]] = (n, c["input"])
    if t == "user":
        for c in e["message"].get("content", []) if isinstance(e["message"].get("content"), list) else []:
            if c.get("type") == "tool_result" and c.get("is_error"):
                txt = c["content"] if isinstance(c["content"], str) else " ".join(x.get("text", "") for x in c["content"] if x.get("type") == "text")
                n, inp = ids.get(c["tool_use_id"], ("?", {}))
                errs.append((n, txt[:400]))
    if t == "result": res = e
print("model", model)
if res: print({k: res.get(k) for k in ["subtype", "num_turns", "duration_ms", "total_cost_usd", "is_error"]})
print("tool calls", sum(calls.values()), dict(calls))
print("sequence", " > ".join(seq))
print("errors", len(errs))
for n, t in errs: print(" -", n, ":", t.replace("\n", " "))
if res and "--final" in sys.argv: print("\nFINAL:\n", res.get("result"))
