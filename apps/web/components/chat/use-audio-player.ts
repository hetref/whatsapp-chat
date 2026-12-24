"use client";

import { useState, useRef, useCallback } from "react";

export interface AudioPlayerControls {
  playingAudio: string | null;
  audioDurations: Record<string, number>;
  audioCurrentTime: Record<string, number>;
  audioRefs: React.MutableRefObject<Record<string, HTMLAudioElement>>;
  handleAudioPlay: (messageId: string, audioUrl: string) => void;
  formatAudioDuration: (seconds: number) => string;
}

export function useAudioPlayer(): AudioPlayerControls {
  const [playingAudio, setPlayingAudio] = useState<string | null>(null);
  const [audioDurations, setAudioDurations] = useState<Record<string, number>>({});
  const [audioCurrentTime, setAudioCurrentTime] = useState<Record<string, number>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement>>({});

  const formatAudioDuration = useCallback((seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }, []);

  const handleAudioPlay = useCallback(
    (messageId: string, audioUrl: string) => {
      // Stop any currently playing audio
      if (playingAudio && playingAudio !== messageId) {
        const current = audioRefs.current[playingAudio];
        if (current) {
          current.pause();
          current.currentTime = 0;
        }
      }

      const audio = audioRefs.current[messageId];
      if (audio) {
        if (playingAudio === messageId) {
          audio.pause();
          setPlayingAudio(null);
        } else {
          if (audio.src !== audioUrl) audio.src = audioUrl;
          audio.play().catch((err) => console.error("Error playing audio:", err));
          setPlayingAudio(messageId);
        }
      } else {
        const newAudio = new Audio(audioUrl);

        newAudio.onloadedmetadata = () => {
          setAudioDurations((prev) => ({ ...prev, [messageId]: newAudio.duration }));
        };
        newAudio.ontimeupdate = () => {
          setAudioCurrentTime((prev) => ({ ...prev, [messageId]: newAudio.currentTime }));
        };
        newAudio.onended = () => {
          setPlayingAudio(null);
          setAudioCurrentTime((prev) => ({ ...prev, [messageId]: 0 }));
        };
        newAudio.onerror = () => {
          console.error("Error playing audio for message:", messageId);
          setPlayingAudio(null);
        };

        audioRefs.current[messageId] = newAudio;
        newAudio.play().catch((err) => console.error("Error starting audio playback:", err));
        setPlayingAudio(messageId);
      }
    },
    [playingAudio]
  );

  return {
    playingAudio,
    audioDurations,
    audioCurrentTime,
    audioRefs,
    handleAudioPlay,
    formatAudioDuration,
  };
}
