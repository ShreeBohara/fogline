"""Run a pinned Django project test with its SQLite suite setup and pytest."""
import os
from pathlib import Path
import sys
import tempfile

import pytest


def run(target, selector):
    root = Path.cwd()
    module = Path(target).relative_to("tests").with_suffix("")
    parts = [*module.parts, *selector.split("::")]
    if not parts or not all(part.isidentifier() for part in parts):
        raise ValueError("invalid Django test label")
    label = ".".join(parts)
    sys.path[:0] = [str(root / "tests"), str(root)]
    os.environ["DJANGO_SETTINGS_MODULE"] = "test_sqlite"

    # Use the project's own app registry, checks, migrations and DB lifecycle.
    # A separate pytest process would lose the in-memory SQLite connection.
    import runtests
    from django.test.runner import DiscoverRunner, iter_test_cases

    pending = Path("/tmp/django-pytest-result.xml")

    class SelectedRunner(DiscoverRunner):
        def run_suite(self, suite, **kwargs):
            cases = list(iter_test_cases(suite))
            if len(cases) != 1 or cases[0].id() != label:
                raise ValueError("Django could not collect the selected test")
            return pytest.main([
                "-q", "--disable-warnings", "-o", "addopts=",
                "--junitxml=" + str(pending), target + "::" + selector,
            ])

        def suite_result(self, suite, result, **kwargs):
            return int(result)

    with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
        os.environ["TMPDIR"] = tmp
        tempfile.tempdir = tmp
        _, state = runtests.setup_run_tests(0, None, None, [label])
        try:
            outcome = SelectedRunner(verbosity=0, interactive=False, parallel=1).run_tests([label])
        finally:
            runtests.teardown_run_tests(state)
    # A report cannot count if project checks or teardown failed.
    if outcome in (0, 1) and pending.is_file():
        pending.replace("/tmp/result")
    return outcome


if __name__ == "__main__":
    sys.exit(run(*sys.argv[1:]))
