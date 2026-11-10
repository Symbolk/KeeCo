import type { ModelProtocol } from '@keeco/shared/api';
import { MEDIA_INFERENCE_INTERFACES } from '@keeco/shared/domain';

export type ApiLanguage = 'curl' | 'python' | 'go' | 'node';
export interface ApiRequestExample {
  title: string;
  url: string;
  modelsUrl: string;
  body: Record<string, unknown>;
  responseDescription: string;
  upload?: { field: string; path: string };
  outputFile?: string;
}

export function mediaRequestExample(
  protocol: ModelProtocol,
  model: string,
  baseUrl: string
): ApiRequestExample {
  const descriptor = MEDIA_INFERENCE_INTERFACES.find((item) => item.protocol === protocol);
  if (!descriptor) throw new Error(`未知推理接口：${protocol}`);
  const example: ApiRequestExample = {
    title: descriptor.label,
    url: `${baseUrl}${descriptor.path}`,
    modelsUrl: `${baseUrl}/models`,
    body: { model },
    responseDescription: '返回上游原生 JSON；用量按该接口的计价配置结算。'
  };
  switch (protocol) {
    case 'cohere.rerank':
      example.body = {
        model,
        query: '如何重置密码？',
        documents: ['在设置中修改密码。', '查看账单。'],
        top_n: 1
      };
      break;
    case 'openai.images.generations':
      example.body = { model, prompt: '一座安静的海边灯塔', n: 1 };
      break;
    case 'openai.images.edits':
      example.body = { model, prompt: '将背景改为晴天', n: 1 };
      example.upload = { field: 'image', path: 'image.png' };
      break;
    case 'openai.images.variations':
      example.body = { model, n: 1 };
      example.upload = { field: 'image', path: 'image.png' };
      break;
    case 'openai.audio.speech':
      example.body = {
        model,
        input: '你好，欢迎使用语音服务。',
        voice: 'alloy',
        response_format: 'mp3'
      };
      example.outputFile = 'speech.mp3';
      example.responseDescription =
        '返回音频二进制，示例保存为 speech.mp3；voice 需选用模型支持的音色。';
      break;
    case 'openai.audio.transcriptions':
    case 'openai.audio.translations':
      example.body = { model, response_format: 'json' };
      example.upload = { field: 'file', path: 'audio.mp3' };
      example.responseDescription = '上传本地音频并返回原生 JSON；返回格式和语种取决于模型能力。';
      break;
  }
  return example;
}

const shellQuote = (value: string) => `'${value.replace(/'/g, `'"'"'`)}'`;

export function buildApiSnippet(
  example: ApiRequestExample,
  tokenEnv: string,
  language: ApiLanguage
): string {
  const payload = JSON.stringify(example.body, null, 2);
  const url = JSON.stringify(example.url);
  const upload = example.upload;
  const output = example.outputFile;
  const formValues = Object.entries(example.body).map(([key, value]) => [key, String(value)]);
  if (language === 'curl') {
    const args = [
      `curl --fail-with-body -X POST ${shellQuote(example.url)}`,
      `  -H "Authorization: Bearer $${tokenEnv}"`
    ];
    if (output) args.push(`  --output ${shellQuote(output)}`);
    if (upload) {
      for (const [key, value] of formValues)
        args.push(`  --form-string ${shellQuote(`${key}=${value}`)}`);
      args.push(`  --form ${shellQuote(`${upload.field}=@${upload.path}`)}`);
      return args.join(' \\\n');
    }
    args.push('  -H "Content-Type: application/json"', "  --data-binary @- <<'TLAIC_JSON'");
    return `${args.join(' \\\n')}\n${payload}\nTLAIC_JSON`;
  }
  if (language === 'python') {
    const call = upload
      ? `with open(${JSON.stringify(upload.path)}, "rb") as source:\n    response = requests.post(${url}, headers=headers, data=payload,\n        files={${JSON.stringify(upload.field)}: (${JSON.stringify(upload.path)}, source)}, timeout=120)`
      : `response = requests.post(${url}, headers=headers, json=payload, timeout=120)`;
    return `import json\nimport os\nfrom pathlib import Path\nimport requests\n\npayload = json.loads(${JSON.stringify(payload)})\napi_key = os.environ[${JSON.stringify(tokenEnv)}]\nheaders = {"Authorization": f"Bearer {api_key}"}\n${call}\nresponse.raise_for_status()\n${output ? `Path(${JSON.stringify(output)}).write_bytes(response.content)` : 'print(response.json())'}`;
  }
  if (language === 'node') {
    const buildBody = upload
      ? `const body = new FormData();\n${formValues.map(([key, value]) => `body.set(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join('\n')}\nbody.set(${JSON.stringify(upload.field)}, new Blob([await readFile(${JSON.stringify(upload.path)})]), ${JSON.stringify(upload.path)});`
      : `const body = JSON.stringify(${payload});`;
    return `import { readFile, writeFile } from 'node:fs/promises';\n\n${buildBody}\nconst response = await fetch(${url}, {\n  method: 'POST',\n  headers: { Authorization: \`Bearer \${process.env.${tokenEnv}}\`${upload ? '' : ", 'Content-Type': 'application/json'"} },\n  body\n});\nif (!response.ok) throw new Error(await response.text());\n${output ? `await writeFile(${JSON.stringify(output)}, Buffer.from(await response.arrayBuffer()));` : 'console.log(await response.json());'}`;
  }
  const imports = [
    '"fmt"',
    '"io"',
    '"net/http"',
    '"os"',
    '"time"',
    ...(upload ? ['"bytes"', '"mime/multipart"'] : ['"strings"'])
  ];
  const buildBody = upload
    ? `var body bytes.Buffer\n\twriter := multipart.NewWriter(&body)\n${formValues.map(([key, value]) => `\tcheck(writer.WriteField(${JSON.stringify(key)}, ${JSON.stringify(value)}))`).join('\n')}\n\tfile, err := os.Open(${JSON.stringify(upload.path)})\n\tcheck(err)\n\tdefer file.Close()\n\tpart, err := writer.CreateFormFile(${JSON.stringify(upload.field)}, ${JSON.stringify(upload.path)})\n\tcheck(err)\n\t_, err = io.Copy(part, file)\n\tcheck(err)\n\tcheck(writer.Close())`
    : `body := strings.NewReader(${JSON.stringify(payload)})`;
  return `package main\n\nimport (\n\t${imports.join('\n\t')}\n)\n\nfunc check(err error) { if err != nil { panic(err) } }\n\nfunc main() {\n\t${buildBody}\n\treq, err := http.NewRequest("POST", ${url}, ${upload ? '&body' : 'body'})\n\tcheck(err)\n\treq.Header.Set("Authorization", "Bearer "+os.Getenv(${JSON.stringify(tokenEnv)}))\n\treq.Header.Set("Content-Type", ${upload ? 'writer.FormDataContentType()' : '"application/json"'})\n\tclient := &http.Client{Timeout: 120 * time.Second}\n\tres, err := client.Do(req)\n\tcheck(err)\n\tdefer res.Body.Close()\n\tdata, err := io.ReadAll(res.Body)\n\tcheck(err)\n\tif res.StatusCode < 200 || res.StatusCode >= 300 { panic(fmt.Sprintf("HTTP %d: %s", res.StatusCode, data)) }\n\t${output ? `check(os.WriteFile(${JSON.stringify(output)}, data, 0600))` : 'fmt.Println(string(data))'}\n}`;
}
