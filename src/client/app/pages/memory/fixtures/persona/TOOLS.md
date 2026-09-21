# TOOLS.md - Local Notes

Skills define _how_ tools work. This file is for _your_ specifics — the stuff that's unique to your setup.

## What Goes Here

Things like:

- Camera names and locations
- SSH hosts and aliases
- Preferred voices for TTS
- Speaker/room names
- Device nicknames
- Anything environment-specific

## Examples

```markdown
### Cameras

- living-room → Main area, 180° wide angle
- front-door → Entrance, motion-triggered

### SSH

- home-server → 192.168.1.100, user: admin

### TTS

- Preferred voice: "Nova" (warm, slightly British)
- Default speaker: Kitchen HomePod
```

## Web Search (webserp)

- **安装位置**: `~/.openclaw/workspace/.venv/bin/webserp`
- **虚拟环境**: `~/.openclaw/workspace/.venv/`
- **Python 版本**: 3.9（已修改源码兼容）
- **Skill 文件**: `~/.openclaw/plugin-skills/webserp/SKILL.md`
- **使用方法**:
  ```bash
  ~/.openclaw/workspace/.venv/bin/webserp "搜索关键词" --engines google,duckduckgo --max-results 5
  ```
- **支持的搜索引擎**: baidu, google, duckduckgo, brave, yahoo, mojeek, startpage, presearch
- **注意**: 当前网络环境可能不稳定，搜索引擎请求可能超时

## Why Separate?

Skills are shared. Your setup is yours. Keeping them apart means you can update skills without losing your notes, and share skills without leaking your infrastructure.

---

Add whatever helps you do your job. This is your cheat sheet.

## Related

- [Agent workspace](/concepts/agent-workspace)
