import base64
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sys
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from ai_gateway import handler
from ai_gateway import request_body
from ai_providers import DEPLOY_MODEL, parse_json_object, upstream


class GatewayTest(unittest.TestCase):
    def test_two_stage_workflow_and_auth(self):
        calls = []
        def fake(provider, body):
            calls.append((provider,body))
            name = body["text"]["format"]["name"]
            if name == "read":
                return {"status":"read","text":"4"}
            if name == "rubric":
                return {"answer":"Beklenen cevap: 4","max":5,"criteria":[{"text":"Doğru sonuç","points":5}],"note":""}
            return {"score":5,"review":False,"note":"Doğru"}

        server = ThreadingHTTPServer(("127.0.0.1",0),handler("device-key",fake,{"responses","gemini","chat"}))
        thread = Thread(target=server.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def call(stage, payload=None, token="device-key"):
            url = f"http://127.0.0.1:{server.server_port}/v1/{stage}"
            request = Request(url,headers={"Authorization":"Bearer "+token},
                              data=None if payload is None else json.dumps(payload).encode())
            with urlopen(request,timeout=5) as response:
                return json.load(response)

        self.assertEqual(call("health"), {"ok":True,"providers":["chat","gemini","responses"]})
        with self.assertRaises(HTTPError) as failure:
            call("health",token="wrong")
        self.assertEqual(failure.exception.code,401)
        options = {"model":"gpt-5.4-nano","effort":"low"}
        for mime, magic in [("image/jpeg",b"\xff\xd8\xff"),("image/png",b"\x89PNG\r\n\x1a\n")]:
            image = base64.b64encode(magic).decode()
            reading = call("read",dict(options,image=image,mime=mime))
            self.assertTrue(calls[-1][1]["input"][0]["content"][0]["image_url"].startswith("data:"+mime))
            grade = call("grade",dict(options,answer="4",max=5,text=reading["text"]))
            self.assertEqual(grade["score"],5)
            self.assertNotIn("input_image",json.dumps(calls[-1][1]))
            rubric = call("rubric",dict(options,image=image,mime=mime))
            self.assertEqual(rubric,{"answer":"Beklenen cevap: 4","max":5,"criteria":[{"text":"Doğru sonuç","points":5}],"note":""})
            self.assertTrue(calls[-1][1]["input"][0]["content"][0]["image_url"].startswith("data:"+mime))
        with self.assertRaises(HTTPError) as failure:
            call("grade",dict(options,model="other",answer="4",max=5,text="4"))
        self.assertEqual(failure.exception.code,400)
        self.assertTrue(all(provider=="responses" and payload["store"] is False for provider,payload in calls))

    def test_provider_wire_formats(self):
        seen = []
        def send(url, headers, body):
            seen.append((url,headers,body))
            if url.endswith(":generateContent"):
                return {"candidates":[{"finishReason":"STOP","content":{"parts":[
                    {"thought":True,"text":"ignored"},{"text":'{"status":"read","text":"4"}'}]}}]}
            if url.endswith("/chat/completions"):
                return {"choices":[{"finish_reason":"stop","message":{
                    "content":'{"score":5,"review":false,"note":"Doğru"}'}}]}
            return {"status":"completed","output":[{"type":"message","content":[
                {"type":"output_text","text":'{"status":"read","text":"4"}'}]}]}

        image = base64.b64encode(b"\xff\xd8\xff").decode()
        credentials = {"GEMINI_API_KEY":"fake-google","DEPLOY_API_KEY":"fake-deploy","OPENAI_API_KEY":"fake-openai"}
        with patch.dict("os.environ",credentials,clear=True):
            for model, effort in [("gemini-4-hydrogen","xhigh"),("gemini-helium","minimal")]:
                body = request_body("read",{"provider":"gemini","model":model,"effort":effort,
                                            "image":image,"mime":"image/jpeg"})
                self.assertEqual(upstream("gemini",body,send)["text"],"4")
                url, headers, payload = seen[-1]
                self.assertTrue(url.endswith(f"{model}:generateContent"))
                self.assertEqual(headers,{"x-goog-api-key":"fake-google"})
                self.assertEqual(payload["contents"][0]["parts"][0]["inlineData"]["mimeType"],"image/jpeg")
                self.assertEqual(payload["generationConfig"]["thinkingConfig"]["thinkingLevel"],effort.upper())
            with self.assertRaises(ValueError):
                request_body("read",{"provider":"gemini","model":"gemini-4-hydrogen","effort":"minimal"})
            body = request_body("grade",{"provider":"chat","model":DEPLOY_MODEL,"effort":"default",
                                         "answer":"4","max":5,"text":"4"})
            self.assertEqual(upstream("chat",body,send)["score"],5)
            url, headers, payload = seen[-1]
            self.assertTrue(url.endswith("/chat/completions"))
            self.assertEqual(headers,{"Authorization":"Bearer fake-deploy"})
            self.assertNotIn("reasoning_effort",payload)
            body = request_body("read",{"provider":"responses","model":"gpt-5.4-mini","effort":"medium",
                                         "image":image,"mime":"image/jpeg"})
            self.assertEqual(upstream("responses",body,send)["text"],"4")
            self.assertTrue(seen[-1][0].endswith("/responses"))
            body = request_body("read",{"provider":"antigravity","model":"gemini-4-hydrogen","effort":"low",
                                         "image":image,"mime":"image/jpeg"})
            observed = []
            def cli(*args):
                observed.extend(args)
                return {"status":"read","text":"4"}
            self.assertEqual(upstream("antigravity",body,send,antigravity=cli)["text"],"4")
            self.assertEqual(observed[:2],["gemini-4-hydrogen","low"])
            self.assertEqual(observed[3:],[ "image/jpeg",image ])
            partial = request_body("grade",{"provider":"chat","model":DEPLOY_MODEL,
                "effort":"default","answer":"4","max":5,"text":"[OKUNAMADI] sonuç 4","status":"uncertain"})
            content = json.loads(partial["input"][0]["content"][0]["text"])
            self.assertEqual(content["student_answer"],{"text":"[OKUNAMADI] sonuç 4","status":"uncertain"})
            self.assertIn("could change the points",partial["instructions"])
            with self.assertRaises(ValueError):
                request_body("grade",{"provider":"antigravity","model":"gemini-helium","effort":"low"})
            rubric_body = request_body("rubric",{"provider":"antigravity","model":"gemini-helium","effort":"low",
                                                 "image":image,"mime":"image/jpeg"})
            self.assertEqual(upstream("antigravity",rubric_body,send,
                antigravity=lambda *_: {"answer":"Ölçüt","max":15,"criteria":[{"text":"Madde 1","points":15}],"note":""})["criteria"][0]["points"],15)
            self.assertEqual(parse_json_object('```json\n{"status":"read","text":"4"}\n```')["text"],"4")
            self.assertEqual(parse_json_object('Sonuç:\n{"score":5,"review":false,"note":"ok"}')["score"],5)


if __name__ == "__main__":
    unittest.main()
