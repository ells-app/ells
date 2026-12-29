# `ells` 명령어

*English: [CLI.md](CLI.md)*

`ells`는 웹 화면 없이 팀을 실행하고, 오래된 기록을 정리합니다. **소스에서 실행하는 경우에만** 있습니다
([소스에서 실행](../README.ko.md#소스에서-실행)). 설치 파일에는 들어 있지 않습니다.

명령은 저장소 폴더에서 실행합니다. 출력하는 글은 설정에서 고른 언어를 따릅니다(고르기 전에는 Windows 언어).

| 명령 | 하는 일 |
|---|---|
| `ells run` | `.ells.json` 파일의 팀을 한 번 실행합니다 |
| `ells prune` | 오래된 실행 기록을 보여 주고, 지우라고 하면 지웁니다 |

`ells --help`, `ells run --help`, `ells prune --help`로 옵션을 볼 수 있습니다.

## `ells run`

팀 파일을 실행하면서 단계를 하나씩 보여 줍니다. 파일은 편집기에서 팀을 열고 메뉴의 **지금 그래프 내보내기**로
받습니다. 입력 정거장에 적어 둔 글과 정거장마다 정한 AI를 그대로 씁니다. 그래서 **앱에서 실행할 때처럼 내 AI
사용량이 나갑니다**.

```powershell
uv run --project apps/engine ells run team.ells.json
```

너무 많이 쓰기 전에 멈추게 하려면 다음처럼 실행합니다.

```powershell
uv run --project apps/engine ells run team.ells.json --max-calls 10
```

| 옵션 | 뜻 |
|---|---|
| `--item-limit N` | 입력에 항목이 여러 개면 N개까지만 씁니다 |
| `--max-calls N` | AI를 N번 부른 뒤 멈춥니다 |
| `--max-tokens N` | 토큰 N개를 쓴 뒤 멈춥니다 |
| `--max-cost-usd X` | 비용이 X달러가 되면 멈춥니다 |
| `--data-dir 폴더` | 기록을 저장할 곳. 기본은 저장소의 `data`, `ELLS_DATA_DIR`가 있으면 그곳 |
| `--quiet` | 요약과 마지막 결과만 보여 줍니다 |
| `--auto-approve` | "사람 승인" 정거장을 묻지 않고 모두 승인합니다 |

한도는 정거장 하나가 끝날 때마다 확인합니다. 실행 중인 정거장은 끝까지 일합니다.

"사람 승인" 정거장이 있는 팀은 `--auto-approve`를 붙여야 합니다. 붙이지 않으면 계속 기다립니다. 명령줄로 시작한
실행은 웹에서 승인할 수 없습니다. `Ctrl+C`로 멈춘 뒤 `--auto-approve`로 다시 실행하거나, 앱에서 실행합니다.

| 종료 코드 | 뜻 |
|---|---|
| 0 | 끝났습니다 |
| 1 | 실패했거나 중단되었습니다 |
| 2 | 파일을 읽지 못했거나 오류가 있어 실행하지 않았습니다 |
| 3 | 한도에 걸려 멈췄습니다 |

실행은 다른 실행처럼 저장되므로, 같은 데이터 폴더를 쓰는 웹 앱의 실행 목록에도 보입니다.

## `ells prune`

정한 기간보다 전에 시작한 실행을 보여 줍니다. **`--yes`를 붙여야만** 그 기록을 체크포인트, 파일과 함께 지웁니다.
진행 중인 실행은 건드리지 않습니다. 지운 것은 되돌릴 수 없습니다.

```powershell
uv run --project apps/engine ells prune --older-than 30d
```

```powershell
uv run --project apps/engine ells prune --older-than 30d --yes
```

| 옵션 | 뜻 |
|---|---|
| `--older-than 기간` | 꼭 적어야 합니다. 시간, 일, 주: `12h`, `30d`, `2w` |
| `--dry-run` | `--yes`가 있어도 보여 주기만 합니다 |
| `--yes` | 실제로 지웁니다 |
| `--data-dir 폴더` | 살펴볼 기록의 위치. 기본값은 `run`과 같습니다 |

설치한 앱의 기록은 다른 곳(`%APPDATA%\ells`)에 있습니다. `--data-dir`로 그곳을 가리키지 않는 한 건드리지 않습니다.
