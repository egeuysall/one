setVolume in audio/player.ts accepts any number. Clamp the stored volume to the range 0 to 100, round it to a whole number, and ignore NaN (keep the old volume).
