import { describe, expect, test } from "bun:test";
import type { CtView } from "../../../server/src/api-types";
import { ctIconName, imageRepo } from "./ct-icon";

const ct = (name: string, ...images: string[]) =>
  ({ name, managed: images.length ? { images: images.map((image) => ({ image })) } : null }) as unknown as CtView;

describe("container icons", () => {
  test.each([
    ["nginx", "nginx"],
    ["nginx:stable", "nginx"],
    ["vaultwarden/server:latest", "vaultwarden/server"],
    ["ghcr.io/requarks/wiki:2", "requarks/wiki"],
    ["registry.example:5000/team/app:1.2@sha256:abc", "team/app"],
    ["localhost/app", "app"],
  ])("%s is the repo %s", (ref, repo) => {
    expect(imageRepo(ref)).toBe(repo);
  });

  test("goes by the image first, then the name", () => {
    expect(ctIconName(ct("ct-a", "vaultwarden/server:latest"))).toBe("key");
    expect(ctIconName(ct("gitea", "ghcr.io/example/thing:1"))).toBe("git");
    expect(ctIconName(ct("dns"))).toBe("globe");
  });

  test("the app wins over its database and proxy", () => {
    expect(ctIconName(ct("a", "postgres:17-alpine", "redis:7", "nextcloud:stable"))).toBe("cloud");
    expect(ctIconName(ct("wiki", "nginx:stable", "postgres:17", "example/thing"))).toBe("book");
    expect(ctIconName(ct("a", "nginx:stable", "postgres:17"))).toBe("route");
    expect(ctIconName(ct("db"))).toBe("database");
  });

  test("a registry's name doesn't count, and neither does part of a word", () => {
    expect(ctIconName(ct("a", "registry.gitlab.com/example/thing"))).toBe("box");
    expect(ctIconName(ct("digit"))).toBe("box");
  });

  test("anything else is a box", () => {
    expect(ctIconName(ct(""))).toBe("box");
    expect(ctIconName(ct("my-thing", "example/thing"))).toBe("box");
  });
});
