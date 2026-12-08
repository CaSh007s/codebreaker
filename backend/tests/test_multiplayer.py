import asyncio
import uuid
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio

from app.services.multiplayer_service import MultiplayerService, ROOM_EXPIRY
from app import socket_manager


@pytest_asyncio.fixture
async def match():
    service = MultiplayerService()
    room_id = f"test-{uuid.uuid4()}"
    await service.create_room(room_id, {"mode": "standard", "level": 4})
    yield service, room_id
    await service.redis_client.delete(service._get_room_key(room_id), f"room_lock:{room_id}")
    await service.redis_client.aclose()


async def register_pair(service, room_id):
    await asyncio.gather(*[
        service.register_player(room_id, f"sid-{i}", {"player_id": f"player-{i}", "username": f"Player{i}", "token": f"test-session-token-{i}"})
        for i in range(2)
    ])


async def start_pair(service, room_id):
    await register_pair(service, room_id)
    await asyncio.gather(*[service.update_player_ready(room_id, f"sid-{i}", True) for i in range(2)])
    return await service.get_room(room_id)


@pytest.mark.asyncio
async def test_simultaneous_registration_and_readiness(match):
    service, room_id = match
    room = await start_pair(service, room_id)
    assert set(room["players"]) == {"player-0", "player-1"}
    assert all(p["is_ready"] for p in room["players"].values())
    assert room["status"] == "playing"
    result = await service.register_player(room_id, "third", {"player_id": "third", "username": "Third", "token": "test-session-token-3"})
    assert result["error"] == "Room is full"
    original_target = room["target"]
    assert await service.update_player_ready(room_id, "sid-0", True) is None
    assert (await service.get_room(room_id))["target"] == original_target


@pytest.mark.asyncio
async def test_concurrent_capacity_and_duplicate_room_creation(match):
    service, room_id = match
    results = await asyncio.gather(*[
        service.register_player(room_id, f"sid-{i}", {
            "player_id": f"player-{i}", "username": f"Player{i}", "token": f"test-session-token-{i}",
        }) for i in range(3)
    ])
    assert sum("error" in result for result in results) == 1
    room = await service.create_room(room_id, {"mode": "overdrive", "level": 6})
    assert len(room["players"]) == 2
    assert room["config"]["level"] == 4


@pytest.mark.asyncio
async def test_abandoning_waiting_room_removes_empty_room(match):
    service, room_id = match
    assert await service.abandon_room(room_id, "sid-without-setup") is None
    assert await service.get_room(room_id) is None


@pytest.mark.asyncio
async def test_abandoning_waiting_player_removes_room_when_last_player_leaves(match):
    service, room_id = match
    await service.register_player(room_id, "sid-0", {
        "player_id": "player-0",
        "username": "Player0",
        "token": "test-session-token-0",
    })
    assert await service.abandon_room(room_id, "sid-0") is None
    assert await service.get_room(room_id) is None


@pytest.mark.asyncio
async def test_malformed_socket_envelope_returns_error():
    with patch.object(socket_manager.sio, "emit", new_callable=AsyncMock) as emit:
        await socket_manager.init_room("sid", None)
        assert emit.call_args.args[0] == "error"
        await socket_manager.join_room("sid", {"room_id": "room", "player_info": {"player_id": []}})
        assert emit.call_args.args[0] == "error"


@pytest.mark.asyncio
async def test_simultaneous_guesses_preserve_both_players(match):
    service, room_id = match
    room = await start_pair(service, room_id)
    guess = "9999" if room["target"] != "9999" else "0000"
    await asyncio.gather(*[service.submit_guess(room_id, f"sid-{i}", guess) for i in range(2)])
    room = await service.get_room(room_id)
    assert [p["progress"]["attempts"] for p in room["players"].values()] == [1, 1]


@pytest.mark.asyncio
async def test_guess_confirms_to_submitter_before_room_broadcast(match):
    service, room_id = match
    room = await start_pair(service, room_id)
    guess = "9999" if room["target"] != "9999" else "0000"
    with patch.object(socket_manager, "multiplayer_service", service), patch.object(
        socket_manager.sio, "emit", new_callable=AsyncMock
    ) as emit:
        result = await socket_manager.submit_guess("sid-0", {"room_id": room_id, "guess": guess})

    assert result == {"ok": True}
    confirmation, broadcast = emit.await_args_list
    assert confirmation.kwargs == {"to": "sid-0", "ignore_queue": True}
    assert confirmation.args[1]["players"]["player-0"]["progress"]["guesses"][0]["guess"] == guess
    assert broadcast.kwargs["room"] == room_id
    assert broadcast.kwargs["skip_sid"] == "sid-0"


@pytest.mark.asyncio
async def test_winning_guess_publishes_final_state_to_the_whole_room_first(match):
    service, room_id = match
    room = await start_pair(service, room_id)
    with patch.object(socket_manager, "multiplayer_service", service), patch.object(
        socket_manager.sio, "emit", new_callable=AsyncMock
    ) as emit:
        result = await socket_manager.submit_guess("sid-0", {"room_id": room_id, "guess": room["target"]})

    assert result == {"ok": True}
    final, chat = emit.await_args_list
    assert final.args[0] == "game_over"
    assert final.kwargs["room"] == room_id
    assert final.kwargs["skip_sid"] is None
    assert final.args[1]["winner_pid"] == "player-0"
    assert final.args[1]["status"] == "finished"
    assert chat.args[0] == "chat_message"


@pytest.mark.asyncio
async def test_disconnect_refresh_and_heartbeat(match):
    service, room_id = match
    await start_pair(service, room_id)
    hint = await service.get_hint(room_id, "sid-0", [])
    await service.leave_room(room_id, "sid-0")
    disconnected = await service.get_room(room_id)
    assert disconnected["players"]["player-0"]["connection_status"] == "disconnected"
    assert "error" in await service.join_room(room_id, "intruder", {"player_id": "player-0", "token": "wrong-token"})
    room = await service.join_room(room_id, "new-sid", {"player_id": "player-0", "token": "test-session-token-0"})
    assert room["players"]["player-0"]["connected"]
    assert room["players"]["player-0"]["connection_status"] == "reconnected"
    assert room["players"]["player-0"]["progress"]["hints"] == [hint]
    await service.leave_room(room_id, "sid-0")
    assert (await service.get_room(room_id))["players"]["player-0"]["connected"]
    await service.redis_client.expire(service._get_room_key(room_id), 5)
    await service.keep_alive(room_id, "new-sid")
    assert await service.redis_client.ttl(service._get_room_key(room_id)) > ROOM_EXPIRY - 5


@pytest.mark.asyncio
async def test_rematch_clears_resignation_and_preserves_score(match):
    service, room_id = match
    await start_pair(service, room_id)
    assert await service.surrender(room_id, "outsider") is None
    room = await service.surrender(room_id, "sid-0")
    assert room["winner_pid"] == "player-1"
    await asyncio.gather(*[service.request_replay(room_id, f"sid-{i}") for i in range(2)])
    room = await service.get_room(room_id)
    assert room["status"] == "playing"
    assert "resigned_pid" not in room and "end_reason" not in room and "winner_pid" not in room
    assert room["players"]["player-1"]["points"] == 500
    room = await service.submit_guess(room_id, "sid-0", room["target"])
    assert room["winner_pid"] == "player-0"
    assert room["end_reason"] == "solved"


@pytest.mark.asyncio
async def test_invalid_guesses_and_hints_do_not_corrupt_room(match):
    service, room_id = match
    await start_pair(service, room_id)
    for guess in ("1", "abcd", 1234):
        assert "error" in await service.submit_guess(room_id, "sid-0", guess)
    hints = await asyncio.gather(*[service.get_hint(room_id, "sid-0", []) for _ in range(3)])
    valid = [h for h in hints if "error" not in h]
    assert len(valid) == 2
    assert len({h["position"] for h in valid}) == 2
    room = await service.get_room(room_id)
    assert room["players"]["player-0"]["progress"]["attempts"] == 0
    with patch.object(socket_manager.sio, "emit", new_callable=AsyncMock) as emit:
        await socket_manager.publish_room("room_update", room)
        public = emit.call_args.args[1]
        assert "target" not in public and "feedback_map" not in public
        assert "hints" not in public["players"]["player-0"]["progress"]
        assert "sid" not in public["players"]["player-0"]
        assert "token" not in public["players"]["player-0"]
    assert "target" in room


@pytest.mark.asyncio
async def test_friend_challenge_lifecycle_and_racing_accepts(match):
    service, room_id = match
    host = str(uuid.uuid4())
    await service.redis_client.delete(service._get_room_key(room_id))
    await service.create_room(room_id, {"level": 4, "mode": "standard"}, host)

    def info(pid):
        return {"player_id": pid, "username": pid, "token": "session-token-for-" + pid}

    await service.register_player(room_id, "host-sid", info("Host"), host)
    friends = [{"user_id": host, "username": "Host", "status": "accepted"}]
    invites = await asyncio.gather(*(service.issue_challenge(room_id, host, "A") for _ in range(2)), return_exceptions=True)
    invite_a, = [result for result in invites if isinstance(result, dict)]
    assert sum(isinstance(result, ValueError) for result in invites) == 1
    assert 299 <= await service.redis_client.ttl(service.challenge_key(host, "A")) <= 300
    assert (await service.challenge_notifications("A", friends))[0]["notification_id"] == invite_a["challenge_id"]
    assert "error" in await service.register_player(room_id, "wrong", info("C"), "C", invite_a["challenge_id"])
    invite_b = await service.issue_challenge(room_id, host, "B")
    with pytest.raises(ValueError):
        await service.issue_challenge(room_id, "A", "C")
    result = await asyncio.gather(*(
        service.register_player(room_id, peer, info(peer), peer, invite["challenge_id"])
        for peer, invite in [("A", invite_a), ("B", invite_b)]
    ))
    assert sum("error" not in room for room in result) == 1
    with pytest.raises(ValueError, match="full"):
        await service.issue_challenge(room_id, host, "C")
    assert not await service.challenge_notifications("A", friends)
    winner = "B" if "error" in result[0] else "A"
    await service.abandon_room(room_id, winner)
    assert not await service.challenge_notifications(winner, friends)
    old = await service.issue_challenge(room_id, host, "C")
    key = service.challenge_key(host, "C")
    await service.redis_client.pexpire(key, 1)
    await asyncio.sleep(0.02)
    assert not await service.challenge_notifications("C", friends)
    fresh = await service.issue_challenge(room_id, host, "C")
    assert old["challenge_id"] != fresh["challenge_id"]
    assert "error" in await service.register_player(room_id, "C", info("C"), "C", old["challenge_id"])
    shared, challenge = await asyncio.gather(
        service.register_player(room_id, "guest", info("Guest")),
        service.register_player(room_id, "C", info("C"), "C", fresh["challenge_id"]),
    )
    assert ("error" in shared) != ("error" in challenge)
    assert not any(p["is_ready"] for p in (await service.get_room(room_id))["players"].values())
    await service.redis_client.delete(*(service.challenge_key(host, peer) for peer in "ABC"))


@pytest.mark.asyncio
async def test_challenge_delivery_and_offline_inbox(monkeypatch, match):
    from httpx import ASGITransport, AsyncClient
    from app import main

    service, room_id = match
    sender, recipient = str(uuid.uuid4()), str(uuid.uuid4())
    await service.redis_client.delete(service._get_room_key(room_id))
    await service.create_room(room_id, {"level": 4, "mode": "standard"}, sender)
    await service.register_player(room_id, "sid", {"player_id": "host", "username": "Host",
                                                  "token": "host-session-token"}, sender)

    async def user(token):
        return {"user_id": token, "username": "Host"} if token in (sender, recipient) else None

    async def friends(user_id):
        return [{"user_id": sender if user_id == recipient else recipient, "username": "Friend", "status": "accepted"}]

    monkeypatch.setattr(main, "multiplayer_service", service)
    monkeypatch.setattr(main.account_service, "get_user", user)
    monkeypatch.setattr(main.account_service, "assert_friends", AsyncMock())
    monkeypatch.setattr(main.account_service, "list_friends", friends)
    monkeypatch.setattr(main.account_service, "list_notifications", AsyncMock(return_value=[]))
    push, realtime = AsyncMock(), AsyncMock()
    monkeypatch.setattr(main.account_service, "send_push", push)
    monkeypatch.setattr(main.sio, "emit", realtime)

    async with AsyncClient(transport=ASGITransport(app=main.app), base_url="http://test") as client:
        url = f"/social/friends/{recipient}/challenge"
        assert (await client.post(url, json={"room_id": room_id})).status_code == 401
        client.cookies.set("codebreaker_session", sender)
        response = await client.post(url, json={"room_id": room_id})
        assert response.status_code == 200
        challenge = response.json()
        assert (await client.get("/social/challenges/cooldowns")).json()[recipient] == challenge["expires_at"]
        push.assert_awaited_once()
        assert push.await_args.args[0] == recipient
        assert push.await_args.args[-1] == challenge
        realtime.assert_any_await("challenges_changed", to=f"account:{recipient}")
        assert (await client.post(url, json={"room_id": room_id})).status_code != 200
        client.cookies.set("codebreaker_session", recipient)
        assert (await client.get("/social/notifications")).json()[0]["payload"] == challenge
    await service.redis_client.delete(service.challenge_key(sender, recipient))
