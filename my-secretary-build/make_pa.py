#!/usr/bin/env python3
"""The one template Arie chose (01-01 12:45Z): the cleaned Personal AI Assistant with My Secretary inside.

Connectors: personal-assistant-ui-mcp (cleaned: no smart home, no Latvian, no test files), daily-news-mcp (as it was),
secretary-mcp (ours). Skills: secretary + mail-handler (ours) and ONE INTERIM assistant skill.
OPEN: the template's own skills were never read (production read blocked); every choice about them stays open,
and the interim skill is replaced by the real ones once the whole template file is copied after the promote.
Writes args/pa-build.json and args/pa-upload-<connector>.json.
"""
import base64, json, os
import make
HERE = make.HERE; PA = os.path.join(make.SRC, "pa"); T = os.environ.get("SOLUTION_ID", "personal-ai-assistant")

SECRETARY, MAIL = make.SKILLS
ASSISTANT = make.skill(
    "personal-assistant", "Personal Assistant",
    "The user's everyday personal assistant in chat: remembers what the user tells it, sets and manages reminders, tells the day's schedule and weather from the user's phone, and gives the daily tech news. Client email is My Secretary's work, not this one's.",
    "You are the user's personal assistant (INTERIM text, to be replaced by the template's own skill). Every user of this app has their own assistant and their own memories and reminders; you only see this user's.\n"
    "Memories: save what the user asks you to remember with the memory tools, and look there before you say you do not know something about them.\n"
    "Reminders: create them with sys.trigger for this user; list them with triggers.list; pause or resume with triggers.toggle; delete one with triggers.deleteDynamic.\n"
    "Schedule and weather: from the user's phone (device.calendar.today, device.calendar.upcoming, device.weather.current); if the phone is not linked, say so in one line.\n"
    "News: news.fetch, then open the Daily News page with the digest.\n"
    "Client email, replies waiting for approval, customers and the secretary's settings belong to My Secretary: say so and let the user ask there.\n"
    "Answer short and plain, in the language the user writes in (Hebrew or English).",
    ["personal-assistant-ui-mcp", "daily-news-mcp", "memory-mcp", "mobile-device-mcp"],
    never=["Tell one user anything about another user", "Invent an event, a reminder or a memory"],
    always=["Answer in the user's language"])
# Arie 01-01 12:59Z: the assistant offers the secretary when the talk fits. First measured WITHOUT these words (does the
# platform's own screen chip lead there by itself?); OFFER=1 adds them.
OFFER_TEXT = "THE SECRETARY INSIDE: this app also has a secretary (named Maya until the user renames her) who answers a business owner's client email from their own Gmail, keeps a customer list and files contracts to their Drive. When the talk touches work like that (clients, a business, email to answer, quotes, contracts, customers), and the user has not set her up, offer her in ONE short line, e.g. 'By the way, I have a secretary who can answer your client emails for you. Want me to set her up?'. Offer it at most once in a conversation, never push, and if they say no, drop it. If they say yes, tell them to say 'set up my secretary' (she opens her setup page).\n"
if os.environ.get("OFFER") == "1":
    ASSISTANT["role"]["persona"] = ASSISTANT["role"]["persona"].replace("Answer short and plain", OFFER_TEXT + "Answer short and plain")
SKILLS = [ASSISTANT, SECRETARY, MAIL]

SOLUTION = json.loads(json.dumps(make.SOLUTION))
SOLUTION.update({
    "id": T, "name": "Personal AI Assistant", "version": "0.2.0",
    "description": "A personal AI assistant for busy people, with a secretary inside. Each user connects their own Gmail, Drive and phone: the assistant keeps their memories, reminders, schedule and daily news; the secretary answers client email in the client's language (the user approves each reply until they switch to automatic), files contracts to the user's Drive and keeps a customer list. One workspace for all users; each user's data, playbook and settings are theirs alone. English and Hebrew.",
})
SOLUTION["skills"] = [{"id": "personal-assistant", "name": "Personal Assistant", "role": "gateway", "description": ASSISTANT["description"], "connectors": ASSISTANT["connectors"]}] + SOLUTION["skills"]
PA_UI = "personal-assistant-ui-mcp"
SOLUTION["ui_plugins"] = SOLUTION["ui_plugins"] + [
    {"id": f"mcp:{PA_UI}:pa-dashboard", "name": "Personal Assistant", "placement": "featured", "surface": {"type": "fullscreen"}},
    {"id": f"mcp:{PA_UI}:schedule-panel", "name": "Schedule"},
    {"id": f"mcp:{PA_UI}:triggers-panel", "name": "Reminders"},
    {"id": f"mcp:{PA_UI}:memories-panel", "name": "Memories"},
    {"id": f"mcp:{PA_UI}:teach-panel", "name": "Teach"},
    {"id": "mcp:daily-news-mcp:news-dashboard", "name": "Daily News"},
]
SOLUTION["platform_connectors"] = SOLUTION["platform_connectors"] + [
    {"id": PA_UI, "description": "The assistant's pages: dashboard, schedule, reminders, memories, teach", "required": True, "used_by": ["personal-assistant"], "source": "solution"},
    {"id": "daily-news-mcp", "description": "The daily tech news and its page", "required": False, "used_by": ["personal-assistant"], "source": "solution"},
    {"id": "memory-mcp", "description": "Each user's own memories", "required": True, "used_by": ["personal-assistant"]},
    {"id": "mobile-device-mcp", "description": "Each user's own phone: calendar, contacts, weather", "required": False, "used_by": ["personal-assistant"]},
]

OWN = {"secretary-mcp": os.path.join(make.SRC, "secretary-mcp"), PA_UI: os.path.join(PA, PA_UI), "daily-news-mcp": os.path.join(PA, "daily-news-mcp")}
NAMES = {"secretary-mcp": "My Secretary store", PA_UI: "Personal Assistant pages", "daily-news-mcp": "Daily News"}

def build_args():
    return {"solution": SOLUTION, "skills": SKILLS,
            "connectors": [{"id": c, "name": NAMES[c], "transport": "stdio", "command": "node", "args": [f"/mcp-store/{c}/server.js"], "ui_capable": True} for c in OWN],
            "mcp_store": {c: make.files(p) for c, p in OWN.items()}}

if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "args"), exist_ok=True)
    a = build_args(); json.dump(a, open(os.path.join(HERE, "args", "pa-build.json"), "w"), ensure_ascii=False, indent=1)
    print("args/pa-build.json", len(json.dumps(a)), "bytes;", {c: len(v) for c, v in a["mcp_store"].items()})
    for c in OWN:
        u = {"solution_id": T, "connector_id": c, "replace": True,
             "files": [{"path": f["path"], "content_base64": base64.b64encode(f["content"].encode()).decode()} for f in a["mcp_store"][c]]}
        json.dump(u, open(os.path.join(HERE, "args", f"pa-upload-{c}.json"), "w"))
    a.pop("mcp_store"); json.dump(a, open(os.path.join(HERE, "args", "pa-build-lite.json"), "w"), ensure_ascii=False)
