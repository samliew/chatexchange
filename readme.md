# ChatExchange

[![Build](https://github.com/samliew/chatexchange/actions/workflows/nodejs.yml/badge.svg)](https://github.com/samliew/chatexchange/actions/workflows/nodejs.yml)

A Node.js (>=20) API for talking to Stack Exchange chat (largely based on [ChatExchange](https://github.com/Manishearth/ChatExchange) for Python).

## Installation

Using npm:

```bash
npm i chatexchange
```

## Example

```ts
import Client, { ChatEventType } from "chatexchange";

const main = async () => {
  const client = new Client("stackoverflow.com", {
    // Optional configuration (all values shown have safe defaults)
    requestTimeoutMs: 30_000,
    wsHeartbeatIntervalMs: 30_000,
    maxCachedUsers: 1_000,
  });

  await client.login("EMAIL", "PASSWORD");

  const me = await client.getMe();
  const myProfile = await client.getProfile(me);
  console.log(`Rooms I am in: ${myProfile.roomCount}`);

  const room = client.getRoom(167908);
  room.ignore(ChatEventType.FILE_ADDED);

  const joined = await client.joinRoom(room);
  if (joined) {
    room.on("message", async (msg) => {
      console.log("Got Message", await msg.plainContent);

      const { eventType, targetUserId } = msg;

      if (eventType === ChatEventType.USER_MENTIONED && targetUserId === me.id) {
        await msg.reply("Hello World!");
      }

      if (eventType === ChatEventType.USER_LEFT) {
        await room.sendMessage("See you around!");
      }
    });

    room.on("error", (err) => {
      console.error("Room error:", err);
    });

    // Leave the room after five minutes
    setTimeout(async () => {
      await room.sendMessage("Bye everyone!");
      await client.leaveRoom(room);
    }, 3e5);

    // Connect to the room, and listen for new events
    await room.watch();
    return;
  }

  await client.logout();
};

main();
```

CommonJS is also supported:

```js
const { Client, ChatEventType } = require("chatexchange");
```

## Implementations

Featured projects using ChatExchange:

- [se-electionbot](https://github.com/samliew/se-electionbot)
