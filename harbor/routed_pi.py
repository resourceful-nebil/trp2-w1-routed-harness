"""Harbor agent adapter for configuration Best.

Harbor's built-in Pi adapter (harbor 0.28.0, harbor.agents.installed.pi.Pi) installs Pi but has no
option to load a third-party extension. This subclass keeps everything Harbor does and, after the
install, copies plugin/ (with policy/policy.json) into ~/.pi/agent/extensions/copperline-router/,
where Pi auto-discovers it. The model passed to Harbor is the router's virtual model, router/auto.
Written for this project (Nebiyou Elias).
"""

from pathlib import Path

from harbor.agents.installed.pi import Pi

_REPO = Path(__file__).resolve().parent.parent
_REMOTE_TMP = "/tmp/copperline-router"
_EXT_DIR = "~/.pi/agent/extensions/copperline-router"


class RoutedPi(Pi):
    async def install(self, environment) -> None:
        await super().install(environment)
        await environment.upload_dir(_REPO / "plugin", _REMOTE_TMP)
        await environment.upload_file(_REPO / "policy" / "policy.json", f"{_REMOTE_TMP}/policy.json")
        await self.exec_as_agent(
            environment,
            command=(
                f"mkdir -p ~/.pi/agent/extensions && rm -rf {_EXT_DIR} && "
                f"cp -r {_REMOTE_TMP} {_EXT_DIR} && ls -R {_EXT_DIR} && "
                "mkdir -p /logs/agent/router && echo plugin-installed > /logs/agent/router/loaded.txt"
            ),
        )
