# Installed skill sources

These project-level skills were copied from audited upstream sources. Revisions below are pinned to the shallow-clone `HEAD` values observed on 2026-11-30. No upstream plugin runtime, executable hook, install hook, or external tool script was installed or run.

| Project skill | Upstream source | Pinned revision | Notes |
|---|---|---|---|
| `ponytail-kiss` | [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), `.agents/rules/ponytail.md` | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` | Upstream is an agent rules file rather than a portable skill. Converted to `SKILL.md`; wording adapted for this project and host. |
| `superpowers-tdd` | [obra/superpowers](https://github.com/obra/superpowers), `skills/test-driven-development` | `22f0b463e7a5e579904dd6211a520321035526f7` | Includes upstream `writing-good-tests.md` reference. |
| `superpowers-debugging` | [obra/superpowers](https://github.com/obra/superpowers), `skills/systematic-debugging` | `22f0b463e7a5e579904dd6211a520321035526f7` | Includes selected Markdown references. Secret-printing diagnostics were changed to report presence only. No upstream shell script copied. |
| `superpowers-code-review` | [obra/superpowers](https://github.com/obra/superpowers), `skills/requesting-code-review` | `22f0b463e7a5e579904dd6211a520321035526f7` | Includes the review prompt template. |
| `superpowers-verification` | [obra/superpowers](https://github.com/obra/superpowers), `skills/verification-before-completion` | `22f0b463e7a5e579904dd6211a520321035526f7` | Used to require fresh evidence for completion claims. |
| `dotnet-csharp` | [dotnet/skills](https://github.com/dotnet/skills), `plugins/dotnet/skills/csharp-expert` | `9eaf7c5a06c28df63e70268ea9c9363c20a7ca04` | Official .NET/C# technical guidance and its reference file. |
| `dotnet-testing` | [dotnet/skills](https://github.com/dotnet/skills), `plugins/dotnet-test/skills/code-testing` | `9eaf7c5a06c28df63e70268ea9c9363c20a7ca04` | Official testing guidance and generation prompt. |
| `dotnet-run-tests` | [dotnet/skills](https://github.com/dotnet/skills), `plugins/dotnet-test/skills/run-tests` | `9eaf7c5a06c28df63e70268ea9c9363c20a7ca04` | Official .NET test execution guidance. |
| `dotnet-webapi` | [dotnet/skills](https://github.com/dotnet/skills), `plugins/dotnet-aspnetcore/skills/dotnet-webapi` | `9eaf7c5a06c28df63e70268ea9c9363c20a7ca04` | Official ASP.NET Core API guidance. |
| `karpathy-guidelines` | [forrestchang/andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills), `skills/karpathy-guidelines` (upstream now redirects to `multica-ai/andrej-karpathy-skills`) | `2c606141936f1eeef17fa3043a72095b4765b9c2` | Upstream `SKILL.md` already used portable skill format; no Claude plugin installed. |

## Compatibility and discovery

Codex supports repository-local skills under `.agents/skills/<name>/SKILL.md`. The installed entries are plain Markdown with valid `name` and `description` frontmatter. Ponytail was converted from an agent rules file; Karpathy already used portable skill format. Claude-specific plugin manifests and all upstream hooks/scripts were excluded.

The repository-local `.agents/skills/` convention and all skill frontmatter were verified locally. The Agent Host catalog also reported these repository skills as discovered in the active session, so a restart is not required for this workspace.
