# Setting up your own signaling server

This is a step-by-step guide for **Chickadee Chat users**, not developers: you don't need to
know how to code or use Git to follow it.

## What is the signaling server, and why run your own?

Chickadee Chat's voice, video, and screen share always travel directly between you and your
friends (peer-to-peer); no server ever sees or touches that media. The **signaling server**'s
only job is the initial introduction: it tells peers "here's how to find each other," then gets
out of the way. A Space you create is hosted on your own PC when your router will open a port for
it, so friends can join while Chickadee is running there; when it won't, the app suggests the public
server shared by everyone instead, or you can run one of your own as below.

Reasons to run your own instead:

- **You don't want to depend on someone else's server.** If the shared default server ever goes
  down or is retired, your Spaces stop working until you point them elsewhere.
- **You can lock it down.** A private server can require a shared password (a "join secret") so
  only people you've told can connect: the default public server has no such gate.
- **It's free**: both cloud hosts below have a free plan.

You'll end up with two pieces of information: a **server address** (something like
`wss://my-server.onrender.com`) and, optionally, a **join secret** (a password you make up).
Both get typed into the app: no files to edit unless you choose the advanced route later in
this guide.

## Option A: Free, always-on hosting on Northflank (recommended)

[Northflank](https://northflank.com) is a cloud hosting service whose free **Sandbox** plan stays
on around the clock, so nobody waits for a sleeping server. Chickadee Chat's own default server
runs there.

### Step 1: Create a Northflank account

Sign up at [northflank.com](https://northflank.com) and choose the free **Sandbox** plan.
Northflank may ask for a payment card to verify you're a real person; the Sandbox plan itself
costs nothing. You do **not** need to link GitHub or fork the Chickadee Chat code.

### Step 2: Create a project

Create a new **project** and pick the **region** closest to you and your friends.

### Step 3: Create the service

Inside the project, click **Create new** → **Service**, choose **Combined service**, and fill it in
like this:

| Field | Value |
|---|---|
| **Service name** | anything you like, e.g. `my-signaling` |
| **Repository** | paste `https://github.com/AshesX/chickadee-chat` |
| **Branch** | `main` |
| **Build type** | **Dockerfile** |
| **Dockerfile location** | `/apps/signaling/Dockerfile` |
| **Build context** | `/` (the default) |

Under **Networking**, Northflank lists port **8080** (HTTP) by itself, read from the Dockerfile.
Make sure that port is **publicly exposed**: that's what gives your server an internet address.

Leave the compute plan as it is (the server uses under 100 MB of memory), and keep it at **one
instance**: the server holds everything in memory, so two instances would split your friends
between them.

### Step 4: (Recommended) lock your server with a password

Under **Environment variables**, add:

| Key | Value |
|---|---|
| `CHICKADEE_JOIN_SECRET` | any password you make up, e.g. `friends-only-2026` |

Without this, anyone who somehow learns your server's address and a Space's invite code could
join, an unlikely but real exposure. Setting this closes it: the app will refuse anyone who
doesn't also supply the matching secret.

If you change the server's code and other people use it, also add `CHICKADEE_SOURCE_URL` with the
address where your changed code is published. The app shows it to everyone on your server.

### Step 5: Create it and grab your server address

Click **Create service**. The first build takes a few minutes. Once the service is running, its
overview page shows its public address, ending in `code.run`. **Change `https://` to `wss://`**:
that's the address the app needs:

```
wss://p01--my-signaling--abc123xyz.code.run
```

## Option B: Free hosting on Render.com

[Render](https://render.com) is a cloud hosting service with a free tier and a web dashboard:
Chickadee Chat's own backup server runs there too. Its free tier sleeps when idle (see the note
below), which is why Northflank comes first.

### Step 1: Create a Render account

Go to [render.com](https://render.com) and sign up (GitHub or email both work; you do **not**
need to fork or otherwise touch the Chickadee Chat code on GitHub for this).

### Step 2: Start a new Web Service

From the Render Dashboard, click **New +** → **Web Service**.

You'll be asked to connect a repository. Look for an option along the lines of **Public Git
Repository** (Render's own wording is "deploy a public repository you don't belong to", exactly
our case). Paste in:

```
https://github.com/AshesX/chickadee-chat
```

and continue.

### Step 3: Configure the build

Render will show a configuration form. Fill it in like this:

| Field | Value |
|---|---|
| **Name** | anything you like, e.g. `my-chickadee-signaling` |
| **Region** | whichever is closest to you or your friends |
| **Branch** | `main` |
| **Root Directory** | leave **blank** |
| **Language / Runtime** | **Docker** |
| **Dockerfile Path** | `apps/signaling/Dockerfile` |
| **Instance Type** | **Free** (to start, see the note below) |

Don't add a `PORT` environment variable: Render sets that automatically and the server already
reads it.

### Step 4: (Recommended) lock your server with a password

Still on the configuration page, find the **Environment Variables** section and add:

| Key | Value |
|---|---|
| `CHICKADEE_JOIN_SECRET` | any password you make up, e.g. `friends-only-2026` |

(Why this matters: see Step 4 of the Northflank option above.)

### Step 5: Deploy and grab your server address

Click **Create Web Service** (or **Deploy Web Service**). Render builds and starts the server:
the first build takes a few minutes; watch the **Logs** tab for:

```
Chickadee signaling server listening on :10000
```

(the port number itself doesn't matter; Render handles that). Once it's up, copy the URL shown
at the top of the service page. It'll look like:

```
https://my-chickadee-signaling.onrender.com
```

**Change `https://` to `wss://`**: that's the address the app needs:

```
wss://my-chickadee-signaling.onrender.com
```

### A note on Render's free tier

Render's free instances **spin down after 15 minutes with no traffic** and take about a minute
to wake back up on the next connection. In practice: if nobody's used your server in a while, the
first friend to join a call will see a delay of up to a minute before it connects. If that's
annoying, upgrading the service to Render's cheapest paid instance type removes the spin-down
entirely (check Render's current pricing; it changes over time).

## Option C: Run it yourself with Docker (advanced)

If you'd rather host on your own always-on PC or home server instead of a cloud provider, and
you're already comfortable with a terminal:

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. Download the Chickadee Chat source as a ZIP from GitHub (green **Code** button → **Download
   ZIP**, no Git required) and extract it.
3. Open a terminal in the extracted folder and run:

   ```bash
   docker build -f apps/signaling/Dockerfile -t chickadee-signaling .
   docker run -d -p 8080:8080 --restart unless-stopped --name chickadee-signaling -e CHICKADEE_JOIN_SECRET=friends-only-2026 chickadee-signaling
   ```

   (drop `-e CHICKADEE_JOIN_SECRET=friends-only-2026` if you don't want a password.)

4. On the same machine or your local network, the server address is `ws://<this-PC's-LAN-IP>:8080`.
5. For friends outside your network to reach it, you'd need to either forward port 8080 on your
   router to this PC, or use a tunneling service (e.g. Cloudflare Tunnel, ngrok): both are
   beyond the scope of this guide, and a cloud host (Option A or B) sidesteps them entirely.
6. A reverse proxy in front of it (nginx, Caddy) must pass the `Host` header through unchanged
   (in nginx, `proxy_set_header Host $host;`): each join is signed for the address the app
   dialed, and the server checks it against `Host`.

## Option D: Host from inside the app

A Space you create is hosted this way when your router will open a port for it, and you don't need any of the above:
the app runs a server for each Space set to **This PC** under **Where it lives** (Space Settings → **Connection**), while the app runs. It has no join secret. It asks your router to forward
its port by itself (UPnP, then NAT-PMP), and the Space's invite code carries your public address,
or the one you enter under **Address friends use** (a dynamic DNS name, say), then your IPv6 address when your router opened it for the app, then your LAN address.
It speaks TLS with a certificate the app makes for itself, and every one of those addresses names
that certificate's fingerprint, so your friends' apps trust it without a certificate authority.
When the router does not cooperate, Settings → Connection says so, and forwarding the TCP port by
hand is the fallback, as in Option C. When friends can't join, see
[Hosting a Space on this PC](hosting-on-this-pc.md).

## Connecting the app to your server

You have two ways to do this. **Use the first one** unless you specifically want your server to
be the app's default for every Space.

### The easy way: a custom server for one Space

This needs no files, and is what most people want: your own Space uses your own server, while
everything else about the app is unchanged.

1. Click the Space banner at the top of the sidebar to open the Space menu, then **Add Space**
   (on first run, the welcome screen opens this step for you).
2. Choose **Create Space** (or **Join Space** if a friend already set one up, see below).
3. Under **Where it lives**, pick **Custom** (to join instead, expand **Show Advanced Connection Settings**).
4. Paste your `wss://…` address into **Signaling Server URL**.
5. If you set a join secret on your server, paste the same value into **Join Secret / Password**.
6. Finish creating the Space as normal.

You can change these later too: open **Space Settings** for that Space (gear icon in the Space
menu) → **Connection**, and pick **Custom** under **Where it lives**: the same two fields
appear, as **Signaling server** and **Join secret**.

Rather keep the default server and use yours only when it is down? The Space Owner can list your
address under **Backup servers** on that same tab instead.

### The global way: make it the app's default everywhere

If you'd rather every Space use your server unless told otherwise, set an environment variable
where the app runs, or drop a `.env` file **next to the app's `.exe`** (only that folder is
read):

```env
CHICKADEE_SIGNALING_URL=wss://my-chickadee-signaling.onrender.com
CHICKADEE_JOIN_SECRET=friends-only-2026
```

`CHICKADEE_JOIN_SECRET` here must be set on **both** the server and every client's
`.env`/environment for the same reason as above.

## Inviting friends to your private server

A Space set to your server carries its address, and any backups the owner added, in its invite
code (the **Invite** button in the Space menu copies it), so a friend on a current Chickadee pastes
the code and joins through your server. Share your **join secret** too, if you set one: it never rides the code, and a friend
enters it under **Show Advanced Connection Settings** when they use **Join Space**.

## Keeping your server up to date

Your server doesn't update itself: neither cloud option above rebuilds when new Chickadee Chat
code comes out. Keep it on the same code as the app: whenever a new version of the app comes
out, update the **server first**, then the app:

- **Northflank:** open your service and start a new build of the latest commit on `main` (from
  the build button in the service header, or the **Builds** page). It deploys by itself once the
  build finishes.
- **Render:** open your service and choose **Manual Deploy** → **Deploy latest commit**.
- **Docker:** download a fresh ZIP, then in the new folder run
  `docker rm -f chickadee-signaling` followed by the same `docker build` and `docker run`
  commands as before.
- **Hosted inside the app:** nothing to do; it updates along with the app.

While the server restarts, your friends' apps reconnect on their own; a call in progress may cut
out for a few seconds meanwhile. The server keeps nothing on disk: the Space's owner, bans, rooms and name
come back from your friends' apps as they reconnect, but the recent chat shown to people joining
starts over empty.

## Troubleshooting

- **"Couldn't reach the signaling server"**: double-check you used `wss://` (not `https://`),
  that the address has no typos, and, on Render's free tier, that you've waited about a minute
  if the server had been idle.
- **A friend can't join even with the right invite code**: did they enter your join secret, if
  you set one, under Advanced Connection Settings? A code copied before the Space was set to your
  server does not carry its address; copy it again.
- **"This server couldn't confirm who you are"**: a proxy in front of the server is rewriting
  the `Host` header; see step 6 of Option C.
- **Something broke right after an app update** (chat, status or file sending misbehaving
  between friends): your server probably isn't on the app's code yet. Update it as described above.
- **Signaling connects but voice/video never does**: a separate, rarer issue, where WebRTC itself
  fails to find a peer-to-peer path, usually because both sides are behind strict ("symmetric")
  NATs. See "Play over the internet" in the main [README](../README.md) for
  running your own TURN relay to cover that case.

## Security notes

Your signaling server is **open by default**: anyone who knows a Space's invite code can join
it, since invite codes are generated locally and aren't secret. `CHICKADEE_JOIN_SECRET` (Step 4
of either cloud option) is the fix. The server also validates and rate-limits everything it
receives, and moderation actions (kicks, bans, locks) are enforced server-side, but none of this
amounts to end-to-end authentication. Treat a server you've shared widely accordingly.

What the server can and can't see: chat, whispers, reactions, names, avatars, statuses, file
names and Space and room names are sealed with a key carried in the invite code, so whoever runs
the server can't read them. Who is online and in which room, who talks, shares or sends files to
whom, and roughly how long each message is do pass through it in the clear.
Voice, video, screen share, soundboard clips and the contents of files you send never touch it.
