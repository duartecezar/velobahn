import { platformText, type Platform } from "@/lib/platform";

/**
 * "Platform 2" as a badge, so it is seen at a glance; amber with "(was 1)" when the train
 * was moved to another platform. `word` shortens it where room is tight ("Pl.").
 */
export function PlatformBadge({ platform, word = "Platform" }: { platform: Platform; word?: string }) {
  return (
    <span className="platform-group" aria-label={platformText(platform)}>
      <span className={platform.was ? "platform moved" : "platform"} aria-hidden="true">
        {word} {platform.track}
      </span>
      {platform.was && (
        <span className="platform-was" aria-hidden="true">
          was {platform.was}
        </span>
      )}
    </span>
  );
}
