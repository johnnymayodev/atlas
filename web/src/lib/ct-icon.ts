// Picks an icon for a CT from its Docker images, or else its name. Only a hint
// for the eye: anything unknown gets a box. components/ct-icon.tsx draws them.
import type { CtView } from "../../../server/src/api-types";

/** Checked in order. A word has to start where a word can start, so "digit" isn't "git". */
const APPS = [
  ["home", "home-?assistant|hass|esphome|zigbee2mqtt|homebridge|openhab|node-red"],
  ["key", "vaultwarden|bitwarden|passbolt|authelia|authentik|keycloak"],
  ["cloud", "nextcloud|owncloud|opencloud|seafile|syncthing"],
  ["film", "jellyfin|plex|emby|kodi|tautulli"],
  ["music", "navidrome|airsonic|lidarr|music"],
  ["image", "immich|photo"],
  ["book", "wiki|mediawiki|dokuwiki|bookstack|calibre|kavita|audiobookshelf"],
  ["file", "paperless|docuseal|stirling|onlyoffice"],
  ["git", "git|forgejo"],
  ["camera", "frigate|zoneminder"],
  ["bot", "ollama|open-webui|litellm"],
  ["rss", "freshrss|miniflux|rss"],
  ["mail", "mail|postfix|dovecot"],
  ["download", "transmission|qbittorrent|deluge|sabnzbd|nzbget"],
  ["archive", "backup|borg|restic|duplicati|kopia"],
  ["shield", "wireguard|wg-easy|tailscale|headscale|cloudflared|openvpn|vpn"],
  ["chart", "grafana|prometheus|influx|uptime|netdata|loki|beszel|zabbix"],
  ["globe", "pihole|pi-hole|adguard|unbound|bind9|technitium|dns"],
] as const;

/** Often a helper next to the real app, so these only count when no app matched. */
const HELPERS = [
  ["route", "nginx|traefik|caddy|haproxy|proxy"],
  ["database", "postgres|mariadb|mysql|mongo|redis|valkey|database|db"],
] as const;

export type CtIconName = (typeof APPS | typeof HELPERS)[number][0] | "box";

type Rules = readonly (readonly [CtIconName, string])[];

function match(rules: Rules, texts: string[]): CtIconName | undefined {
  return rules.find(([, words]) => {
    const pattern = new RegExp(`(?<![a-z])(?:${words})`, "i");
    return texts.some((t) => pattern.test(t));
  })?.[0];
}

/** `ghcr.io/requarks/wiki:2@sha256:…` → `requarks/wiki` */
export function imageRepo(ref: string): string {
  const parts = ref.replace(/@.*$/, "").split("/");
  // A registry host has a dot or a port, or is localhost.
  if (parts.length > 1 && /[.:]|^localhost$/.test(parts[0]!)) parts.shift();
  return parts.join("/").replace(/:[^/:]*$/, "");
}

export function ctIconName(ct: Pick<CtView, "name" | "managed">): CtIconName {
  const images = (ct.managed?.images ?? []).map((i) => imageRepo(i.image));
  const name = [ct.name];
  return match(APPS, images) ?? match(APPS, name) ?? match(HELPERS, images) ?? match(HELPERS, name) ?? "box";
}
