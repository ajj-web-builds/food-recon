import { describe, expect, it, vi } from "vitest";
import { DRIVE_SCOPE, GIS_SRC, GisError, createGis, type GisTokenResponse, type GoogleGlobal } from "@/lib/sources/gis";

function fakeGoogle(respond: (cb: (r: GisTokenResponse) => void) => void) {
  const init = vi.fn();
  const revoke = vi.fn((_t: string, done?: () => void) => done?.());
  const g: GoogleGlobal = {
    accounts: {
      oauth2: {
        initTokenClient: (cfg) => {
          init(cfg);
          return { requestAccessToken: () => respond(cfg.callback) };
        },
        revoke,
      },
    },
  };
  return { g, init, revoke };
}

describe("I6-AC-8: GIS wrapper", () => {
  it("loads the script on demand from the Google URL, then requests exactly the drive.readonly scope", async () => {
    const f = fakeGoogle((cb) => cb({ access_token: "tok", expires_in: "3599" }));
    let loaded = false;
    const loadScript = vi.fn(async () => { loaded = true; });
    const gis = createGis({ clientId: "client-id.example", getGoogle: () => (loaded ? f.g : undefined), loadScript });
    expect(loadScript).not.toHaveBeenCalled();
    const t = await gis.signIn();
    expect(loadScript).toHaveBeenCalledWith(GIS_SRC);
    expect(GIS_SRC).toBe("https://accounts.google.com/gsi/client");
    expect(t).toEqual({ accessToken: "tok", expiresInSec: 3599 });
    expect(f.init).toHaveBeenCalledTimes(1);
    expect(f.init.mock.calls[0][0].client_id).toBe("client-id.example");
    expect(f.init.mock.calls[0][0].scope).toBe("https://www.googleapis.com/auth/drive.readonly");
    expect(DRIVE_SCOPE).toBe("https://www.googleapis.com/auth/drive.readonly");
  });

  it("does not load the script when the global already exists", async () => {
    const f = fakeGoogle((cb) => cb({ access_token: "tok", expires_in: 60 }));
    const loadScript = vi.fn(async () => {});
    await createGis({ clientId: "c", getGoogle: () => f.g, loadScript }).signIn();
    expect(loadScript).not.toHaveBeenCalled();
  });

  it("without a client ID it is not configured and never loads the script", async () => {
    const loadScript = vi.fn(async () => {});
    const gis = createGis({ clientId: undefined, getGoogle: () => undefined, loadScript });
    expect(gis.configured).toBe(false);
    await expect(gis.signIn()).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    expect(loadScript).not.toHaveBeenCalled();
  });

  it("maps a script failure, a denial and a missing token to plain errors", async () => {
    const fail = createGis({ clientId: "c", getGoogle: () => undefined, loadScript: async () => { throw new Error("x"); } });
    await expect(fail.signIn()).rejects.toMatchObject({ code: "SCRIPT_FAILED" });
    const denied = fakeGoogle((cb) => cb({ error: "access_denied" }));
    await expect(createGis({ clientId: "c", getGoogle: () => denied.g }).signIn()).rejects.toBeInstanceOf(GisError);
    await expect(createGis({ clientId: "c", getGoogle: () => denied.g }).signIn()).rejects.toMatchObject({ code: "DENIED" });
    const none = fakeGoogle((cb) => cb({}));
    await expect(createGis({ clientId: "c", getGoogle: () => none.g }).signIn()).rejects.toMatchObject({ code: "NO_TOKEN" });
  });

  it("defaults a missing expires_in to one hour", async () => {
    const f = fakeGoogle((cb) => cb({ access_token: "tok" }));
    expect((await createGis({ clientId: "c", getGoogle: () => f.g }).signIn()).expiresInSec).toBe(3600);
  });

  it("revoke calls google.accounts.oauth2.revoke with the token", async () => {
    const f = fakeGoogle((cb) => cb({ access_token: "tok" }));
    await createGis({ clientId: "c", getGoogle: () => f.g }).revoke("tok");
    expect(f.revoke).toHaveBeenCalledWith("tok", expect.any(Function));
  });
});
