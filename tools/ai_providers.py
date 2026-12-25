"""Provider transport for the ExamReader gateway."""
import json
import os
import re
import urllib.request
from urllib.parse import urlsplit

GEMINI = {"gemini-4-hydrogen", "gemini-helium"}
OPENAI = {"gpt-5.4-nano", "gpt-5.4-mini"}
DEPLOY_MODEL = "deepseek-ai/deepseek-v4.1-flash-1214"
DEPLOY_BASE = "https://api.deploy.com/api/v1"
LEVELS = {"low", "medium", "high"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def http_json(url, key_headers, body):
    req = urllib.request.Request(url, data=json.dumps(body).encode(),
                                 headers={**key_headers, "Content-Type": "application/json"})
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=100) as response:
        return json.loads(response.read(2_000_000))


def credential(name):
    value = os.environ.get(name)
    if not value:
        raise ValueError("Provider credentials missing")
    return value


def chat_key():
    base = os.environ.get("CHAT_COMPATIBLE_BASE_URL",DEPLOY_BASE).rstrip("/")
    return os.environ.get("CHAT_COMPATIBLE_API_KEY") or (
        os.environ.get("DEPLOY_API_KEY") if base == DEPLOY_BASE else None)


def validate_profile(stage, provider, model, effort):
    if provider in ("gemini", "antigravity"):
        levels = LEVELS | {"xhigh"}
        if provider == "gemini" and model == "gemini-helium":
            levels.add("minimal")
        valid = model in GEMINI and effort in levels and (provider == "gemini" or stage in ("read", "rubric"))
    elif provider == "responses":
        valid = model in OPENAI and effort in LEVELS
    elif provider == "chat":
        allowlist = {item.strip() for item in os.environ.get("CHAT_COMPATIBLE_MODELS", DEPLOY_MODEL).split(",")}
        valid = isinstance(model, str) and model in allowlist and effort in LEVELS | {"default"}
    else:
        valid = False
    if not valid:
        raise ValueError("Unsupported provider, model or reasoning level")


def parse_json_object(raw):
    text = raw.strip()
    fenced = re.fullmatch(r"```(?:json)?\s*([\s\S]*?)\s*```", text, re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    try:
        reply = json.loads(text)
    except ValueError:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            raise
        reply = json.loads(text[start : end + 1])
    if not isinstance(reply, dict):
        raise ValueError("Expected JSON object")
    return reply


def read_response(result, provider):
    if provider == "responses":
        if result.get("status") != "completed":
            raise ValueError("Incomplete response")
        text = "".join(part["text"] for item in result["output"] if item.get("type") == "message"
                       for part in item.get("content", []) if part.get("type") == "output_text")
    elif provider == "gemini":
        candidate = result["candidates"][0]
        if candidate.get("finishReason") != "STOP":
            raise ValueError("Incomplete Gemini response")
        text = "".join(part.get("text", "") for part in candidate["content"]["parts"]
                       if not part.get("thought"))
    else:
        choice = result["choices"][0]
        if choice.get("finish_reason") != "stop":
            raise ValueError("Incomplete Chat response")
        text = choice["message"]["content"]
    return parse_json_object(text)


def upstream(provider, body, send=http_json, antigravity=None):
    if provider == "responses":
        result = send("https://api.openai.com/v1/responses",
                      {"Authorization": "Bearer " + credential("OPENAI_API_KEY")}, body)
        return read_response(result, provider)
    content = body["input"][0]["content"][0]
    schema = body["text"]["format"]["schema"]
    model, effort = body["model"], body["reasoning"]["effort"]
    has_image = content["type"] == "input_image"
    if has_image:
        image_header, encoded = content["image_url"].split(",")
        mime = image_header.removeprefix("data:").removesuffix(";base64")
    if provider == "gemini":
        part = {"inlineData": {"mimeType": mime, "data": encoded}} if has_image else {"text": content["text"]}
        payload = {
            "systemInstruction": {"parts": [{"text": body["instructions"]}]},
            "contents": [{"role": "user", "parts": [part]}],
            "generationConfig": {"responseMimeType": "application/json", "responseJsonSchema": schema,
                                 "maxOutputTokens":body["max_output_tokens"],
                                 "thinkingConfig":{"thinkingLevel":effort.upper()}},
        }
        result = send(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                      {"x-goog-api-key":credential("GEMINI_API_KEY")},payload)
        return read_response(result, provider)
    instructions = body["instructions"] + " Return only a JSON object with this schema: " + json.dumps(schema)
    if provider == "antigravity":
        if antigravity is None or not has_image:
            raise ValueError("Antigravity CLI reading is disabled")
        return antigravity(model, effort, instructions, mime, encoded)
    if provider != "chat":
        raise ValueError("Unknown provider")
    base = os.environ.get("CHAT_COMPATIBLE_BASE_URL",DEPLOY_BASE).rstrip("/")
    endpoint = urlsplit(base)
    if (endpoint.scheme != "https" or not endpoint.hostname or endpoint.username is not None or
            endpoint.password is not None or endpoint.query or endpoint.fragment):
        raise ValueError("Chat endpoint must use HTTPS")
    user = ([{"type":"image_url","image_url":{"url":content["image_url"]}}]
            if has_image else content["text"])
    payload = {"model":model,"messages":[{"role":"system","content":instructions},
               {"role":"user","content":user}],"response_format":{"type":"json_object"},
               "max_tokens":body["max_output_tokens"]}
    if effort != "default":
        payload["reasoning_effort"] = effort
    key = chat_key()
    if not key:
        raise ValueError("Provider credentials missing")
    result = send(base + "/chat/completions",{"Authorization":"Bearer "+key},payload)
    return read_response(result, provider)


def load_antigravity():
    # Import the existing isolated ACP adapter only on explicitly enabled servers.
    from examreader.providers.base import ProviderFailure
    from examreader.providers.recognition_antigravity import _run

    def read(model, effort, instructions, mime, encoded):
        try:
            reply = _run(model,[{"type":"text","text":instructions},
                               {"type":"image","mimeType":mime,"data":encoded}],90,effort)
            return parse_json_object(reply.raw)
        except ProviderFailure as error:
            raise ValueError(f"Antigravity failed: {error}") from error
    return read
