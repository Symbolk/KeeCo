/** Decode only the top-level summary string while agent.finish arguments arrive.
 * This is a bounded, provisional projection, never validation or a completion receipt. */
export class FinalAnswerPreview {
  private depth = 0;
  private rootObject = false;
  private stage: 'key' | 'colon' | 'value' = 'key';
  private key = '';
  private string = false;
  private keyString = false;
  private capture = false;
  private escape = false;
  private unicode: string | null = null;
  private surrogate = '';
  private ended = false;
  private count = 0;

  push(fragment: string): string {
    let output = '';
    const decoded = (char: string) => {
      if (this.keyString) {
        if (this.key.length < 64) this.key += char;
      } else if (this.capture) {
        const value = this.surrogate + char;
        this.surrogate = '';
        const last = value.charCodeAt(value.length - 1);
        if (last >= 0xd800 && last <= 0xdbff) {
          this.surrogate = value.slice(-1);
          output += value.slice(0, -1);
        } else output += value;
      }
    };
    for (const char of fragment) {
      if (this.ended || ++this.count > 262144) break;
      if (this.string) {
        if (this.unicode !== null) {
          if (!/^[0-9a-f]$/i.test(char)) {
            this.ended = true;
            break;
          }
          this.unicode += char;
          if (this.unicode.length === 4) {
            decoded(String.fromCharCode(parseInt(this.unicode, 16)));
            this.unicode = null;
          }
        } else if (this.escape) {
          this.escape = false;
          if (char === 'u') this.unicode = '';
          else {
            const value = (
              {
                '"': '"',
                '\\': '\\',
                '/': '/',
                b: '\b',
                f: '\f',
                n: '\n',
                r: '\r',
                t: '\t'
              } as Record<string, string>
            )[char];
            if (value === undefined) {
              this.ended = true;
              break;
            }
            decoded(value);
          }
        } else if (char === '\\') this.escape = true;
        else if (char === '"') {
          this.string = false;
          if (this.capture) {
            this.ended = true;
            break;
          }
          if (this.keyString) this.stage = 'colon';
        } else {
          if (char.charCodeAt(0) < 32) {
            this.ended = true;
            break;
          }
          decoded(char);
        }
        continue;
      }
      if (char === '{' || char === '[') {
        if (this.depth === 0) this.rootObject = char === '{';
        this.depth++;
      } else if (char === '}' || char === ']') this.depth--;
      else if (char === '"') {
        this.string = true;
        this.keyString = this.rootObject && this.depth === 1 && this.stage === 'key';
        this.capture =
          this.rootObject && this.depth === 1 && this.stage === 'value' && this.key === 'summary';
        if (this.keyString) this.key = '';
      } else if (this.depth === 1 && char === ':') this.stage = 'value';
      else if (this.depth === 1 && char === ',') this.stage = 'key';
    }
    return output;
  }
}
