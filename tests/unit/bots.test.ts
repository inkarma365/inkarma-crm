import { describe, expect, it } from "vitest";
import { describeDevice, isLikelyBot } from "@/domain/bots";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0";

describe("isLikelyBot", () => {
  it.each([
    ["WhatsApp", "WhatsApp/2.23.20.0 A"],
    ["facebookexternalhit", "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"],
    ["TelegramBot", "TelegramBot (like TwitterBot)"],
    ["Slackbot", "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)"],
    ["Outlook Safe Links", "Mozilla/4.0 (compatible; MSIE 7.0; Windows NT 6.1; Microsoft Office Outlook 15)"],
    ["GoogleImageProxy", "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)"],
    ["curl", "curl/8.4.0"],
    ["Googlebot", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"],
    ["headless Chrome", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/126.0.0.0 Safari/537.36"],
    ["Proofpoint", "Mozilla/5.0 Proofpoint URL Defense"],
    ["python-requests", "python-requests/2.31.0"],
    ["empty", ""],
    ["missing", null],
    ["blank", "   "],
  ])("%s is a bot", (_n, ua) => expect(isLikelyBot(ua)).toBe(true));

  it.each([["iPhone Safari", IPHONE], ["Android Chrome", ANDROID], ["Windows Edge", EDGE], ["Mac Safari", MAC], ["Firefox", FIREFOX]])(
    "%s is not a bot",
    (_n, ua) => expect(isLikelyBot(ua)).toBe(false),
  );
});

describe("describeDevice", () => {
  it("names system and browser", () => {
    expect(describeDevice(IPHONE)).toBe("iPhone · Safari");
    expect(describeDevice(ANDROID)).toBe("Android · Chrome");
    expect(describeDevice(EDGE)).toBe("Windows · Edge");
    expect(describeDevice(MAC)).toBe("Mac · Safari");
    expect(describeDevice(FIREFOX)).toBe("Linux · Firefox");
  });
  it("falls back to «Browser»", () => {
    expect(describeDevice(null)).toBe("Browser");
    expect(describeDevice("")).toBe("Browser");
    expect(describeDevice("Mystery/1.0")).toBe("Browser");
  });
});
