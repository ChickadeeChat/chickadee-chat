# Hosting a Space on this PC

A Space set to **This PC** lives on your computer: friends join it through Chickadee running
here, so it is up only while Chickadee runs. The app asks your router to open a port for it
(UPnP, then NAT-PMP), and the Space's invite code carries the addresses friends use to reach you.
Hosting only decides whether friends can **join**; calls, chat and files then go directly between
you, so a call problem is a different one (see **Network check** in Settings → **Connection**).

This guide covers keeping a Space up from an always-on PC, then what to do when friends can't
join; each of those sections starts with what the app shows you.

## Check first

Open **Settings** → **Connection** and look at the **Hosting on this PC** card:

- **Reachability**: what your router told the app.
- **Port**: the TCP port your Space uses.
- **Addresses**: what invite codes carry, in order.

Once a friend joins from outside your network, the row adds "Confirmed · a friend joined from
outside your network". Until then, "Reachable from the internet" only means the router agreed to
open the port; if a friend can't join, read "Windows Firewall" below.

## Hosting from an always-on PC

A PC that only hosts needs no window. If this PC already hosts the Space, turn on **Settings** →
**Connection** → **Host only** and close the window.

To host from a different PC, set it up once in the full app there:

1. Join the Space with its invite code.
2. In the Space's settings, turn on **Back up this Space here**.
3. Ask the Space's owner to click **Allow**, then **Make primary**, while this PC's app is open in
   the Space.
4. Turn on **Settings** → **Connection** → **Host only**, then close the window.

From then on Chickadee runs from the tray icon with no window: it starts with Windows, installs
updates by itself and checks hosting again when the PC wakes. Click the tray icon, or start
Chickadee again, to open the full window; closing it returns to the tray. While it hosts,
Chickadee also keeps the PC from falling asleep by itself; closing a laptop's lid or choosing
Sleep still puts it to sleep.

## "Port mapping unavailable"

Your router didn't open the port. Usually **UPnP is turned off** in it, which is common on routers
from internet providers.

Fix it one of two ways:

1. **Turn on UPnP.** Open your router's settings page (often `http://192.168.1.1` or
   `http://192.168.2.254`; the address is usually printed on the router), find UPnP (sometimes
   "UPnP IGD" or "Universal Plug and Play") and turn it on. Restart Chickadee; Reachability
   should read "Reachable from the internet".
2. **Forward the port by hand.** In the router's port forwarding page, add a rule:
   - Protocol: **TCP**
   - Outside (external) port and inside (internal) port: the **Port** shown in Settings
   - Device or address: this PC, the line under **Addresses** that starts with `192.168.`,
     `10.` or `172.`

   Then enter your public address under **Address friends use** in Settings: a "what is my IP"
   website shows it, or use a dynamic DNS name (see "Old invite codes stop working" below).
   Without it, invite codes carry only this PC's home-network address, because the app learns
   your public address from the router only when the router opens the port itself.

   Keep the port the same from then on: changing it breaks invite codes already sent and your
   forwarding rule. A router may hand this PC a different address after a restart; giving the PC
   a fixed address in the router (often "DHCP reservation") keeps the rule pointing at it.

## "LAN only" with nothing about another router

**Open a port on my router** is off in Settings, so the app doesn't ask the router. Turn it back
on, or forward the port by hand as above, including **Address friends use**.

## "LAN only" with "behind another router or a shared address"

Your router has no public internet address of its own, so no port it opens can be reached from
outside. Two common causes:

- **Your provider shares one address among many customers** (called CGNAT).
- **There are two routers in a row**, for example your own behind the provider's box.

To tell: in your router's settings, look at its internet (WAN) address. If it starts with `10.`,
`100.64` to `100.127`, `172.16` to `172.31` or `192.168.`, or differs from what a "what is my IP"
website shows, you are in this case.

What to do:

- **Ask your provider for a public IPv4 address.** Many give one free or for a small fee.
- **Two routers:** put the provider's box in bridge mode, or forward the port on both.
- **IPv6 may still work.** If the card shows an **IPv6** row reading "Open", friends with IPv6
  can join with the same code.
- Otherwise, see "When nothing works" below.

## The router agrees, but friends still can't join: Windows Firewall

The first time you host, Windows asks whether to allow Chickadee Chat on your network. If that
was cancelled, or your network is set to **Public**, Windows blocks friends even though the
router forwards them.

1. Open **Windows Security** → **Firewall & network protection** → **Allow an app through
   firewall**.
2. Click **Change settings**, find **Chickadee Chat**, and tick the network type you are on
   (**Private** at home).
3. If your home network is set to Public, make it Private: Windows **Settings** → **Network &
   internet** → your connection → **Private network**.

## Old invite codes stop working

Your internet address changed; most home connections change it now and then. Friends who were
connected follow along; new friends need a fresh invite code.

For a code that keeps working, get a free dynamic DNS name (many routers have this built in,
under "DDNS") and enter it under **Address friends use**. Invite codes then lead with that name.

## The Space goes away when the PC sleeps

The Space is up only while Chickadee runs here and the PC is awake. While hosting, closing the
window keeps Chickadee running in the tray; quitting it or letting the PC sleep takes the Space
offline. With **Host only** on, Chickadee keeps the PC awake while it hosts; otherwise set Windows
sleep to **Never** while friends use it (Windows **Settings** → **System** → **Power**).

## "Port N is in use"

Another program already uses that port. Close it, or enter a different **Port** in Settings, then
send friends a new invite code (and update a forwarding rule if you made one).

## A friend can't join, but others can

Some networks (work, school, some public Wi-Fi) block connections to unusual ports. That friend
can try another network, such as a phone hotspot.

## When nothing works

Move the Space off this PC: open **Space Settings** → **Connection** and, under **Where it
lives**, pick **Community** and a server from its list, or **Custom** with a server you run (see
[Setting up your own signaling server](self-hosting-signaling-server.md)). Then copy a fresh invite
code for your friends: their app points at your PC until they paste it, or until they pick the same
Community server in their own Space Settings → Connection.
