"""Phase 27b: the update check. GitHub is imitated; no test goes to the internet."""

import httpx
import pytest

from agentloom import __version__
from agentloom.about import LATEST_RELEASE, RELEASES_PAGE, release_of


def github(status: int, body=None):
    def answer(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == LATEST_RELEASE
        return httpx.Response(status, json=body)

    return httpx.MockTransport(answer)


def release(tag: str, **more):
    return {"tag_name": tag, "html_url": f"{RELEASES_PAGE}/tag/{tag}", **more}


def test_only_final_versions_count():
    assert release_of("v0.10.0") > release_of("v0.9.9")  # by number, not by letter
    assert release_of("1.2.3+build.4") == (1, 2, 3)
    assert release_of("v1.0.0-rc.1") is None and release_of("nightly") is None


@pytest.mark.parametrize(("status", "body", "found"), [
    (200, release("v99.0.0"), "newer"),
    (200, release(f"v{__version__}"), "latest"),
    (200, release("v0.0.1"), "latest"),
    (200, release("v99.0.0", prerelease=True), "latest"),
    (200, release("v99.0.0", draft=True), "latest"),
    (200, release("v99.0.0-beta.1"), "latest"),
    (404, {"message": "Not Found"}, "latest"),
    (403, {"message": "rate limit"}, "refused"),
    (200, {"unexpected": 1}, "refused"),
])
def test_the_answer_of_github(client, status, body, found):
    client.app.state.update_transport = github(status, body)
    got = client.post("/about/check-update").json()
    assert got["status"] == found
    assert got["url"].startswith(RELEASES_PAGE)


def test_a_page_outside_the_releases_is_never_offered(client):
    client.app.state.update_transport = github(200, {"tag_name": "v99.0.0", "html_url": "https://example.com/x"})
    assert client.post("/about/check-update").json()["url"] == RELEASES_PAGE


def test_without_internet_it_says_so(client):
    def fail(request):
        raise httpx.ConnectError("no network", request=request)

    client.app.state.update_transport = httpx.MockTransport(fail)
    assert client.post("/about/check-update").json()["status"] == "offline"


def test_nothing_is_asked_unless_the_button_is_pressed(client):
    def fail(request):
        raise AssertionError("asked without being told to")

    client.app.state.update_transport = httpx.MockTransport(fail)
    for path in ("/about", "/settings", "/templates", "/runs"):
        assert client.get(path).status_code == 200
