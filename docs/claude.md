# Reviewing with Claude Code

polyglots can use Anthropic's Claude Code CLI (`claude`) as the agent that
judges translations. It is the default reviewer. It needs no setup beyond
installing it and signing in: polyglots hands it the lookup tools on every run.

You need a Claude Pro, Max, Ultra, Team, Enterprise or Console account. The
free plan does not include Claude Code. The Claude desktop app does not
provide the `claude` command, so having the app is not enough.

## Install it

On Windows, in PowerShell or Command Prompt:

```
powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"
```

On macOS or Linux, in a terminal:

```
curl -fsSL https://claude.ai/install.sh | bash
```

Then open a new terminal window and check it:

```
claude --version
```

Other ways to install it are on
[Claude Code's setup page](https://code.claude.com/docs/en/setup).

## Sign in

```
claude auth login
```

Your browser opens. Sign in with your Claude account, then return to the
terminal.

## Use it in polyglots

In the app, choose Claude in the setup wizard's AI step. It can also install
Claude Code and open the sign-in for you. On the command line:

```
polyglots config set reviewProvider claude
polyglots doctor
```

`doctor` says whether Claude Code is ready. It sends no prompt.

## If `claude` is not found

polyglots also looks in the folder Claude Code's installer uses, so it can find
`claude` when your terminal cannot. For your terminal, open a new window first:
one that was open before the install does not know the new command.

On Windows, the installer may say that its folder is not in your `PATH`. Add
the folder with these two lines in PowerShell:

```
$currentPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
[Environment]::SetEnvironmentVariable('PATH', ("$currentPath;$env:USERPROFILE\.local\bin" -replace ';+', ';').TrimStart(';'), 'User')
```

Then open a new PowerShell window and run `claude --version`. For anything
else, see
[Claude Code's install help](https://code.claude.com/docs/en/troubleshoot-install).

## Good to know

- **The model is Claude Code's own default, unless you choose one.** To choose
  one for polyglots only:

  ```
  polyglots config set claude.model sonnet
  ```

  `opus`, `sonnet` and `haiku` each stand for the newest model of their kind; a
  full model name works too. An empty value removes the choice. In the web
  interface it is under **Settings › AI**. Another model reviews again rather
  than reusing what the previous one said.
- **Usage.** A review counts against your Claude plan's limits.
- **Tools.** During a review the agent may use only three lookup tools:
  the glossary, your translation memory, and translate.wordpress.org's
  consistency data.
- **Verdicts are kept per agent.** Switching between claude, antigravity and
  codex reviews a file again.
