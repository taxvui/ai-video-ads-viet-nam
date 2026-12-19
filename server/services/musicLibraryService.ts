import fs from "node:fs";
import path from "node:path";
import { DIRS, toStoragePublicUrl } from "../paths";
import type { BackgroundMusicTrack } from "../../shared/types";

interface TrackSpec {
  id: string;
  name: string;
  mood: string;
  tempoBpm: number;
  chordsHz: number[][];
  arpPattern: number[];
  brightness: number;
}

const TRACK_SPECS: TrackSpec[] = [
  {
    id: "bgm-tre-trung",
    name: "Nhịp Điệu Trẻ Trung Năng Động",
    mood: "Tươi sáng, bắt nhịp xu hướng TikTok & đồ uống, mỹ phẩm",
    tempoBpm: 118,
    chordsHz: [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 349.23],
      [196.0, 246.94, 293.66, 392.0],
    ],
    arpPattern: [0, 1, 2, 3, 2, 1, 3, 2],
    brightness: 0.9,
  },
  {
    id: "bgm-sang-trong",
    name: "Giai Điệu Sang Trọng Tinh Tế",
    mood: "Thanh lịch, êm ái cho nước hoa, thời trang thiết kế & nhà hàng cao cấp",
    tempoBpm: 92,
    chordsHz: [
      [220.0, 261.63, 329.63, 415.3],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 369.99],
      [164.81, 207.65, 246.94, 329.63],
    ],
    arpPattern: [0, 2, 1, 3, 0, 2, 3, 1],
    brightness: 0.55,
  },
  {
    id: "bgm-cam-xuc",
    name: "Khúc Nhạc Nhẹ Nhàng Truyền Cảm",
    mood: "Ấm áp, sâu lắng cho kể chuyện thương hiệu & chăm sóc da",
    tempoBpm: 84,
    chordsHz: [
      [261.63, 329.63, 392.0, 523.25],
      [196.0, 246.94, 293.66, 392.0],
      [220.0, 261.63, 329.63, 440.0],
      [174.61, 220.0, 261.63, 349.23],
    ],
    arpPattern: [0, 1, 2, 1, 3, 2, 1, 2],
    brightness: 0.45,
  },
  {
    id: "bgm-khuyen-mai",
    name: "Nhịp Trống Sôi Động Siêu Ưu Đãi",
    mood: "Hào hứng, thúc đẩy chốt đơn khuyến mãi giờ vàng & khai trương",
    tempoBpm: 126,
    chordsHz: [
      [293.66, 369.99, 440.0, 587.33],
      [246.94, 293.66, 369.99, 493.88],
      [196.0, 246.94, 293.66, 392.0],
      [220.0, 277.18, 329.63, 440.0],
    ],
    arpPattern: [0, 2, 3, 2, 1, 3, 2, 3],
    brightness: 1.0,
  },
  {
    id: "bgm-truyen-thong",
    name: "Âm Hưởng Quê Hương Việt Ấm Áp",
    mood: "Ngũ cung nhẹ nhàng cho ẩm thực Việt, áo dài & đặc sản vùng miền",
    tempoBpm: 88,
    chordsHz: [
      [261.63, 293.66, 329.63, 392.0],
      [220.0, 261.63, 293.66, 392.0],
      [196.0, 261.63, 293.66, 440.0],
      [220.0, 293.66, 329.63, 440.0],
    ],
    arpPattern: [0, 1, 2, 3, 2, 3, 1, 0],
    brightness: 0.6,
  },
];

function synthesizeAmbientCommercialWav(spec: TrackSpec, durationSec = 24): Buffer {
  const sampleRate = 44100;
  const numChannels = 2;
  const totalSamples = sampleRate * durationSec;
  const dataBytes = totalSamples * numChannels * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  // Ghi tiêu đề chuẩn RIFF WAV PCM 16-bit Stereo
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * 2, 28);
  buffer.writeUInt16LE(numChannels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);

  const beatDuration = 60 / spec.tempoBpm;
  const eighthDuration = beatDuration / 2;
  const barDuration = beatDuration * 4;

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.floor(t / barDuration) % spec.chordsHz.length;
    const chord = spec.chordsHz[chordIdx];

    // Lớp hòa âm nền ấm (Warm Pad)
    let padL = 0;
    let padR = 0;
    for (let c = 0; c < chord.length; c++) {
      const freq = chord[c];
      const detune = c % 2 === 0 ? 1.0015 : 0.9985;
      padL += Math.sin(2 * Math.PI * freq * t) * 0.09;
      padR += Math.sin(2 * Math.PI * freq * detune * t) * 0.09;
    }

    // Lớp giai điệu rải hợp âm êm ái (Pluck Arpeggio)
    const stepIdx = Math.floor(t / eighthDuration);
    const localStepTime = t - stepIdx * eighthDuration;
    const env = Math.exp(-localStepTime * 7.5);
    const noteFreq = chord[spec.arpPattern[stepIdx % spec.arpPattern.length]] * 2;
    const pluck =
      (Math.sin(2 * Math.PI * noteFreq * t) +
        spec.brightness * 0.35 * Math.sin(2 * Math.PI * noteFreq * 2 * t)) *
      env *
      0.14;

    // Nhịp bass trầm nhẹ nhàng giữ tiết tấu quảng cáo
    const beatTime = t % beatDuration;
    const bassEnv = Math.exp(-beatTime * 6.0);
    const bass = Math.sin(2 * Math.PI * (chord[0] / 2) * t) * bassEnv * 0.16;

    // Mờ dần đầu và cuối để lặp mượt
    let masterEnv = 1.0;
    if (t < 0.4) masterEnv = t / 0.4;
    else if (t > durationSec - 0.6) masterEnv = Math.max(0, (durationSec - t) / 0.6);

    const leftVal = Math.max(-0.95, Math.min(0.95, (padL + pluck * 0.9 + bass) * masterEnv));
    const rightVal = Math.max(-0.95, Math.min(0.95, (padR + pluck * 1.1 + bass) * masterEnv));

    buffer.writeInt16LE(Math.round(leftVal * 32767), offset);
    buffer.writeInt16LE(Math.round(rightVal * 32767), offset + 2);
    offset += 4;
  }

  return buffer;
}

let cachedTracks: BackgroundMusicTrack[] | null = null;

export function ensureMusicLibrary(): BackgroundMusicTrack[] {
  if (cachedTracks) return cachedTracks;

  const tracks: BackgroundMusicTrack[] = [];
  for (const spec of TRACK_SPECS) {
    const filePath = path.join(DIRS.seedsMusic, `${spec.id}.wav`);
    if (!fs.existsSync(filePath)) {
      const wavBuf = synthesizeAmbientCommercialWav(spec, 24);
      fs.writeFileSync(filePath, wavBuf);
    }
    tracks.push({
      id: spec.id,
      name: spec.name,
      mood: spec.mood,
      tempoBpm: spec.tempoBpm,
      audioUrl: toStoragePublicUrl(filePath),
      localFilePath: filePath,
    });
  }

  cachedTracks = tracks;
  return tracks;
}

export function getMusicTrackById(id: string): BackgroundMusicTrack | null {
  const list = ensureMusicLibrary();
  return list.find((t) => t.id === id) || null;
}
