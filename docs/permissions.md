# Permissions

Shift+tab cycles the mode. `/permissions bypass|ask|plan` sets it.

| Mode | Writes | Commands |
| --- | --- | --- |
| `bypass` (default) | after checks pass | runs any shell line the director sends |
| `ask` | after you say y | shows each command, runs it on y |
| `plan` | never | never. Writes `PLAN.md` with the functions and commands it would use |

## sudo

`one` does not change sudo and does not handle your password. Commands run with input closed, so a command that wants a password fails at once instead of hanging. To let bypass use sudo, do it yourself, once:

```bash
sudo -v
```

then start `one` from the same terminal, or add a sudoers rule of your own for the commands you trust. Do not give a model blanket `NOPASSWD: ALL`.

## Where code is checked

Every change is checked in a Docker sandbox before it is written. Commands you run through `one` are not sandboxed.
