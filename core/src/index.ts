export * as fw from './fw';
export * as color from './color';
export * as jpeg from './jpeg';
export * as wallpaper from './wallpaper';
export * as card from './card';
export * from './app';
export { FirmwareError } from './fw';
export { ColorError } from './color';
export { JpegError } from './jpeg';
export type { LangCode, NameValidation } from './fw';
export type { CameraModel } from './wallpaper';
export type { Sampling } from './jpeg';
export { FIRMWARE_VERSION, LANGS, SLOTS, ICON_W, ICON_H, OFFICIAL_CLARITY, SOFT_FOCUS_GAINS, SOFT_FOCUS_LEVELS, SOFT_FOCUS_STRENGTHS } from './fw';
export type { ClarityChange, SoftFocusLevel, SoftFocusStrength } from './fw';
export type { BuiltRatio, RatioSpec } from './fw';
export { FACTORY_LOOK_IDS, ORDER_COUNT, MAX_CUSTOM_RATIOS, MAX_NAME_LENGTH, validateLookLayout, validateRatioName, EXTRA_NAME_MAX, MAX_EXTRA_SLOTS, validateExtraSlotName, SHUTDOWN_MAX_PICTURES, SHUTDOWN_NAME_MAX, encodeShutdownPicture, validateShutdownName } from './fw';
export type { ExtraSlotSpec, LookLayout, ShutdownPictureSpec } from './fw';
export { HALATION, halateRgba, halationLight } from './fw';
export { HLG_SLOT_NAME, RATIO_ICON_H, RATIO_ICON_W, drawHlgIcon, hlgSlotSpec } from './fw/aspect';
export { batteryIcons } from './fw/aspect/battery';
export { CAMERA_GRID, GRID_LINE_COUNT, isCameraGrid } from './fw/aspect/grid';
export type { CustomGrid, GridLines } from './fw/aspect/grid';
export { CAMERA_GRID_COLOUR, CAMERA_PRESETS, DEFAULT_FRAMING_PALETTE, FRAMING_MAX_ELEMENTS, FRAMING_MAX_FRAMES, FRAMING_MAX_RECORDS, FRAMING_PALETTE_SIZE, argbOf, clonePreset, compilePreset, defaultFramingGuides, evaluateBoxes, framingProblem, framingRects, framingValues, isCameraPreset, upgradeFramingGuides, validFramingGuides } from './fw/gr4v120/aspect/framing';
export type { CompiledPreset, FramingBox, FramingCentre, FramingColour, FramingDash, FramingDiagonals, FramingElement, FramingFrame, FramingFrameBox, FramingGolden, FramingGrid, FramingGuides, FramingLine, FramingOutline, FramingPreset, FramingRect } from './fw/gr4v120/aspect/framing';
export type { ShadeTone } from './fw/aspect';
export type { RatioPreview } from './app';

export { GR3X_160, GR3_210, GR3_PROFILES, GR3X_SYMBOLS, GR3X_BLOCKERS, gr3ProfileOf, gr3xOffset, openGr3xOfficial } from './fw/gr3x/profile';
export type { Gr3Profile } from './fw/gr3x/profile';
/** The programs for the cameras' later firmware (see fw/release.ts and tools/port). */
export { GR3X_170, GR3_220, GR3X_171, GR3_221 } from './fw/gr3-profiles';
export { FIRMWARE_VERSION as FIRMWARE_VERSION_120 } from './fw/gr4v120/profile';
import { FIRMWARE_VERSION as FIRMWARE_VERSION_121 } from './fw/gr4v121';
export { FIRMWARE_VERSION_121 };
export { GFX_RATIOS, GR3X_BASE_SIZES, GR3X_MAX_CUSTOM_RATIOS, GR3X_RATIO_NAME_MAX, GR3X_T4_CUSTOM, planGr3xMenu, planGr3xRatio, validateGr3xRatioName } from './fw/gr3x/geometry';
export { GR3X_FILM_IDS, GR3X_FILM_NAMES } from './fw/gr3x/look-resources';

export { buildK3DspFiles, buildAndVerifyK3DspFiles, DSP_EXPECTED_SHA256, K3_FW_EXPECTED_BYTES, K3_FW_EXPECTED_SHA256 } from './fw/k3-dsp';
export type { DspWeightPreset, DspCardFiles } from './fw/k3-dsp';
