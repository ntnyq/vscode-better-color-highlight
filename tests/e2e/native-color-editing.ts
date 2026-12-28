import {
  Color,
  ColorInformation,
  ConfigurationTarget,
  EndOfLine,
  Range,
  Uri,
  WorkspaceEdit,
  commands,
  languages,
  window,
  workspace,
} from 'vscode'
import type { ColorPresentation, Hover, TextDocument } from 'vscode'
import {
  assertHostPickerUnchanged,
  assertPickerSettings,
  assertMergedSwatches,
  assertProviderChanges,
  assertRulerReuse,
} from './host-color-provider.ts'
import {
  assertCondition,
  assertEqual,
  waitForConfigValue,
  waitForHighlightState,
} from './shared.ts'
import type { ReportProgress } from './shared.ts'

const CONFIG_SECTION = 'color-highlight'
const ALPHA_COMMAND = 'color-highlight.adjustColorAlpha'
const EDITING_SETTINGS = ['enableColorPicker', 'enableHover'] as const

interface NativeColorFixture {
  readonly name: string
  readonly languageId: string
  readonly source: string
  readonly afterPicker: string
  readonly afterAlpha: string
  readonly afterSourceAlpha?: string
  readonly byteAlpha?: boolean
  readonly genericEdits?: boolean
  readonly pickerColor?: Color
  readonly sourceColor?: Color
  readonly preservesPickerNoop?: boolean
}

const NATIVE_COLOR_FIXTURES: readonly NativeColorFixture[] = [
  {
    name: 'Trigonometric and exponential CSS math offers complete generic edits',
    languageId: 'plaintext',
    source: 'rgb(calc(sin(pi / 2) * 255) sqrt(0) log(1) / exp(0))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Inverse trigonometric CSS hue offers complete generic edits',
    languageId: 'plaintext',
    source: 'hsl(atan2(0, 1) 100% 50% / cos(0))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'hsl(0 100% 50% / 0.9)',
    genericEdits: true,
  },
  {
    name: 'Relative CSS powers offer complete generic edits',
    languageId: 'plaintext',
    source: 'rgb(from red sqrt(r * r) g b / pow(alpha, 2))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Hypotenuse mix weights offer complete generic edits',
    languageId: 'plaintext',
    source:
      'color-mix(in srgb, red hypot(30%, 40%), red calc(sin(pi / 2) * 50%))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Exponential alpha offers complete generic edits',
    languageId: 'plaintext',
    source: 'alpha(from red / exp(log(alpha)))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Sign-related absolute CSS math offers complete generic edits',
    languageId: 'plaintext',
    source: 'rgb(abs(-255) sign(0%) abs(-0) / sign(1deg))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Sign-related relative CSS math offers complete generic edits',
    languageId: 'plaintext',
    source: 'rgb(from red abs(r) sign(g) b / abs(alpha))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Sign-related mix weights offer complete generic edits',
    languageId: 'plaintext',
    source: 'color-mix(in srgb, red abs(-50%), red calc(sign(1%) * 50%))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Sign-related alpha math offers complete generic edits',
    languageId: 'plaintext',
    source: 'alpha(from red / abs(alpha * sign(-1)))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Stepped CSS math offers complete generic edits',
    languageId: 'plaintext',
    source: 'rgb(round(254.6) mod(-10, 5) rem(10, 5))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Calculated mix weights offer complete generic edits',
    languageId: 'plaintext',
    source: 'color-mix(in srgb, red round(49%, 10%), red calc(50%))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Modern absolute RGB math offers complete generic edits',
    languageId: 'plaintext',
    source:
      'rgb(min(calc(510 / 2), 255) max(0, -1) clamp(0, 0, 255) / calc(50% * 2))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Legacy absolute RGB percentage math offers complete generic edits',
    languageId: 'plaintext',
    source: 'rgba(calc(50% * 2), min(0%, 10%), clamp(0%, 0%, 100%), calc(1))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Legacy absolute HSL angle math offers complete generic edits',
    languageId: 'plaintext',
    source:
      'hsla(calc(1turn - 360deg), min(100%, 100%), clamp(0%, 50%, 100%), calc(100% / 1))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'hsl(0 100% 50% / 0.9)',
    genericEdits: true,
  },
  {
    name: 'Absolute color-space math offers complete generic edits',
    languageId: 'plaintext',
    source: 'color(srgb calc(1) min(0, .1) max(0, -1) / clamp(0%, 100%, 100%))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Absolute math in mix operands offers complete generic edits',
    languageId: 'plaintext',
    source: 'color-mix(in srgb, rgb(calc(255) 0 0), rgb(min(255, 300) 0 0))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Absolute math in alpha source offers complete generic edits',
    languageId: 'plaintext',
    source: 'alpha(from rgb(calc(255) 0 0) / clamp(0, calc(.5 + .5), 1))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Relative CSS math offers complete generic edits',
    languageId: 'plaintext',
    source: 'rgb(from red min(r, calc(255)) max(g, 0) clamp(0, b, 255))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'CSS alpha math offers complete generic edits',
    languageId: 'plaintext',
    source: 'alpha(from red / clamp(0, max(min(alpha, 1), .5), 1))',
    afterPicker: 'rgba(0, 255, 0, 0.5)',
    afterAlpha: 'rgba(0, 255, 0, 0.4)',
    afterSourceAlpha: 'rgba(255, 0, 0, 0.9)',
    genericEdits: true,
  },
  {
    name: 'Compose packed ARGB with integer suffix',
    languageId: 'kotlin',
    source: 'Color( 0xFFFF0000UL )',
    afterPicker: 'Color( 0x8000FF00UL )',
    afterAlpha: 'Color( 0x6700FF00UL )',
    byteAlpha: true,
  },
  {
    name: 'Compose named floats with comments and trailing comma',
    languageId: 'kotlin',
    source: 'Color(blue = 0F, /* brand */ red = 1F, green = 0F, alpha = 1F,)',
    afterPicker:
      'Color(blue = 0F, /* brand */ red = 0F, green = 1F, alpha = 0.5F,)',
    afterAlpha:
      'Color(blue = 0F, /* brand */ red = 0F, green = 1F, alpha = 0.4F,)',
  },
  {
    name: 'Compose alpha insertion before a line comment',
    languageId: 'kotlin',
    source: 'Color(1f, 0f, 0f // keep the closing parenthesis\n)',
    afterPicker: 'Color(0f, 1f, 0f, 0.5f // keep the closing parenthesis\n)',
    afterAlpha: 'Color(0f, 1f, 0f, 0.4f // keep the closing parenthesis\n)',
  },
  {
    name: 'Compose HSL',
    languageId: 'kotlin',
    source: 'Color.hsl(0f, 1f, 0.5f)',
    afterPicker: 'Color.hsl(120f, 1f, 0.5f, 0.5f)',
    afterAlpha: 'Color.hsl(120f, 1f, 0.5f, 0.4f)',
  },
  {
    name: 'Compose named HSV',
    languageId: 'kotlin',
    source: 'Color.hsv(hue = 0f, saturation = 1f, value = 1f)',
    afterPicker:
      'Color.hsv(hue = 120f, saturation = 1f, value = 1f, alpha = 0.5f)',
    afterAlpha:
      'Color.hsv(hue = 120f, saturation = 1f, value = 1f, alpha = 0.4f)',
  },
  {
    name: 'Compose explicit sRGB with named alpha insertion',
    languageId: 'kotlin',
    source: 'Color(1F, 0f, 0F, colorSpace = ColorSpaces.Srgb // keep\n)',
    afterPicker:
      'Color(0F, 1f, 0F, colorSpace = ColorSpaces.Srgb, alpha = 0.5f // keep\n)',
    afterAlpha:
      'Color(0F, 1f, 0F, colorSpace = ColorSpaces.Srgb, alpha = 0.4f // keep\n)',
    afterSourceAlpha:
      'Color(1F, 0f, 0F, colorSpace = ColorSpaces.Srgb, alpha = 0.9f // keep\n)',
  },
  {
    name: 'Compose linear sRGB converts picker channels',
    languageId: 'kotlin',
    source: 'Color(1F, 0f, 0F, 1F, ColorSpaces.LinearSrgb)',
    pickerColor: new Color(128 / 255, 128 / 255, 128 / 255, 0.5),
    afterPicker:
      'Color(0.215861F, 0.21586f, 0.21586F, 0.5F, ColorSpaces.LinearSrgb)',
    afterAlpha:
      'Color(0.215861F, 0.21586f, 0.21586F, 0.4F, ColorSpaces.LinearSrgb)',
    afterSourceAlpha: 'Color(1F, 0f, 0F, 0.9F, ColorSpaces.LinearSrgb)',
  },
  {
    name: 'Compose Display P3 retains wide-gamut channels on source alpha edits',
    languageId: 'kotlin',
    source:
      'androidx.compose.ui.graphics.Color(1.0000000F, 0.0000000f, 0F, colorSpace = androidx.compose.ui.graphics.colorspace.ColorSpaces.DisplayP3,)',
    pickerColor: new Color(0, 0, 0, 0.5),
    afterPicker:
      'androidx.compose.ui.graphics.Color(0F, 0f, 0F, colorSpace = androidx.compose.ui.graphics.colorspace.ColorSpaces.DisplayP3, alpha = 0.5f,)',
    afterAlpha:
      'androidx.compose.ui.graphics.Color(0F, 0f, 0F, colorSpace = androidx.compose.ui.graphics.colorspace.ColorSpaces.DisplayP3, alpha = 0.4f,)',
    afterSourceAlpha:
      'androidx.compose.ui.graphics.Color(1.0000000F, 0.0000000f, 0F, colorSpace = androidx.compose.ui.graphics.colorspace.ColorSpaces.DisplayP3, alpha = 0.9f,)',
  },
  {
    name: 'Compose HSL uses native linear RGB channels',
    languageId: 'kotlin',
    source: 'Color.hsl(0f, 0f, .5f, colorSpace = ColorSpaces.LinearSrgb)',
    sourceColor: new Color(188 / 255, 188 / 255, 188 / 255, 1),
    afterPicker:
      'Color.hsl(120f, 1f, 0.5f, colorSpace = ColorSpaces.LinearSrgb, alpha = 0.5f)',
    afterAlpha:
      'Color.hsl(120f, 1f, 0.5f, colorSpace = ColorSpaces.LinearSrgb, alpha = 0.4f)',
    afterSourceAlpha:
      'Color.hsl(0f, 0f, .5f, colorSpace = ColorSpaces.LinearSrgb, alpha = 0.9f)',
  },
  {
    name: 'Compose HSV in Display P3',
    languageId: 'kotlin',
    source:
      'Color.hsv(hue = 0f, saturation = 1f, value = 1f, colorSpace = ColorSpaces.DisplayP3)',
    pickerColor: new Color(0, 0, 0, 0.5),
    afterPicker:
      'Color.hsv(hue = 0f, saturation = 0f, value = 0f, colorSpace = ColorSpaces.DisplayP3, alpha = 0.5f)',
    afterAlpha:
      'Color.hsv(hue = 0f, saturation = 0f, value = 0f, colorSpace = ColorSpaces.DisplayP3, alpha = 0.4f)',
    afterSourceAlpha:
      'Color.hsv(hue = 0f, saturation = 1f, value = 1f, colorSpace = ColorSpaces.DisplayP3, alpha = 0.9f)',
  },
  {
    name: 'Compose picker alpha-only and no-op preserve wide-gamut source precision',
    languageId: 'kotlin',
    source:
      'Color(1.0000000F,0.010000001f,0F,alpha=.123456789F,colorSpace=ColorSpaces.DisplayP3)',
    sourceColor: new Color(1, 0, 0, 0.123),
    pickerColor: new Color(1, 0, 0, 0.5),
    preservesPickerNoop: true,
    afterPicker:
      'Color(1.0000000F,0.010000001f,0F,alpha=0.5F,colorSpace=ColorSpaces.DisplayP3)',
    afterAlpha:
      'Color(1.0000000F,0.010000001f,0F,alpha=0.4F,colorSpace=ColorSpaces.DisplayP3)',
  },
  {
    name: 'Compose nested comments do not bind fake parameters or truncate edits',
    languageId: 'kotlin',
    source:
      'Color(1F,0f,0F, /* outer /* inner */\n alpha=.3f, colorSpace=ColorSpaces.Srgb) */ colorSpace=ColorSpaces.DisplayP3)',
    pickerColor: new Color(0, 0, 0, 0.5),
    afterPicker:
      'Color(0F,0f,0F, /* outer /* inner */\n alpha=.3f, colorSpace=ColorSpaces.Srgb) */ colorSpace=ColorSpaces.DisplayP3, alpha = 0.5f)',
    afterAlpha:
      'Color(0F,0f,0F, /* outer /* inner */\n alpha=.3f, colorSpace=ColorSpaces.Srgb) */ colorSpace=ColorSpaces.DisplayP3, alpha = 0.4f)',
    afterSourceAlpha:
      'Color(1F,0f,0F, /* outer /* inner */\n alpha=.3f, colorSpace=ColorSpaces.Srgb) */ colorSpace=ColorSpaces.DisplayP3, alpha = 0.9f)',
  },
  {
    name: 'Android Java non-nested comments survive picker and alpha commands',
    languageId: 'java',
    source: 'android.graphics.Color.rgb(255, /* outer /* inner */ 0, 0)',
    afterPicker:
      'android.graphics.Color.argb(128, 0, /* outer /* inner */ 255, 0)',
    afterAlpha:
      'android.graphics.Color.argb(103, 0, /* outer /* inner */ 255, 0)',
    afterSourceAlpha:
      'android.graphics.Color.argb(230, 255, /* outer /* inner */ 0, 0)',
    byteAlpha: true,
  },
  {
    name: 'Android Kotlin nested comments survive picker and alpha commands',
    languageId: 'kotlin',
    source:
      'android.graphics.Color.rgb(255, /* outer /* inner */\n fake=2) */ 0, 0)',
    afterPicker:
      'android.graphics.Color.argb(128, 0, /* outer /* inner */\n fake=2) */ 255, 0)',
    afterAlpha:
      'android.graphics.Color.argb(103, 0, /* outer /* inner */\n fake=2) */ 255, 0)',
    afterSourceAlpha:
      'android.graphics.Color.argb(230, 255, /* outer /* inner */\n fake=2) */ 0, 0)',
    byteAlpha: true,
  },
  {
    name: 'Android Java RGB to ARGB',
    languageId: 'java',
    source: 'android.graphics.Color.rgb(255, /* green */ 0, 0 // blue\n)',
    afterPicker:
      'android.graphics.Color.argb(128, 0, /* green */ 255, 0 // blue\n)',
    afterAlpha:
      'android.graphics.Color.argb(103, 0, /* green */ 255, 0 // blue\n)',
    byteAlpha: true,
  },
  {
    name: 'Android Java float RGB to ARGB',
    languageId: 'java',
    source: 'android.graphics.Color.rgb (/* red */ 1F, 0F, 0F)',
    afterPicker: 'android.graphics.Color.argb (0.5F, /* red */ 0F, 1F, 0F)',
    afterAlpha: 'android.graphics.Color.argb (0.4F, /* red */ 0F, 1F, 0F)',
  },
  {
    name: 'Android Kotlin parseColor',
    languageId: 'kotlin',
    source: 'Color.parseColor("#FFFF0000")',
    afterPicker: 'Color.parseColor("#8000FF00")',
    afterAlpha: 'Color.parseColor("#6700FF00")',
    byteAlpha: true,
  },
  {
    name: 'Android XML alpha-first resource',
    languageId: 'xml',
    source: '#FFFF0000',
    afterPicker: '#8000FF00',
    afterAlpha: '#6700FF00',
    byteAlpha: true,
  },
  {
    name: 'SwiftUI explicit color space and opacity insertion',
    languageId: 'swift',
    source: 'SwiftUI.Color(.sRGB, red: 1, /* brand */ green: 0, blue: 0)',
    afterPicker:
      'SwiftUI.Color(.sRGB, red: 0, /* brand */ green: 1, blue: 0, opacity: 0.5)',
    afterAlpha:
      'SwiftUI.Color(.sRGB, red: 0, /* brand */ green: 1, blue: 0, opacity: 0.4)',
  },
  {
    name: 'UIKit alpha and comments',
    languageId: 'swift',
    source: 'UIKit.UIColor(red: 1, green: 0, /* brand */ blue: 0, alpha: 1)',
    afterPicker:
      'UIKit.UIColor(red: 0, green: 1, /* brand */ blue: 0, alpha: 0.5)',
    afterAlpha:
      'UIKit.UIColor(red: 0, green: 1, /* brand */ blue: 0, alpha: 0.4)',
  },
  {
    name: 'Unity integer Color gains float channels before a line comment',
    languageId: 'csharp',
    source: 'new UnityEngine.Color(1, 0, 0 // keep the closing parenthesis\n)',
    afterPicker:
      'new UnityEngine.Color(0.2f, 0.4f, 0.6f, 0.5f // keep the closing parenthesis\n)',
    afterAlpha:
      'new UnityEngine.Color(0.2f, 0.4f, 0.6f, 0.4f // keep the closing parenthesis\n)',
    pickerColor: new Color(0.2, 0.4, 0.6, 0.5),
  },
  {
    name: 'Unity four-channel Color preserves float suffixes',
    languageId: 'csharp',
    source: 'new UnityEngine.Color (1F, 0f, 0F, 1F)',
    afterPicker: 'new UnityEngine.Color (0F, 1f, 0F, 0.5F)',
    afterAlpha: 'new UnityEngine.Color (0F, 1f, 0F, 0.4F)',
  },
  {
    name: 'Unity global named Color preserves comments and inserts alpha',
    languageId: 'csharp',
    source: 'new global::UnityEngine.Color(b: 0F, /* brand */ r: 1F, g: 0F)',
    afterPicker:
      'new global::UnityEngine.Color(b: 0F, /* brand */ r: 0F, g: 1F, a: 0.5F)',
    afterAlpha:
      'new global::UnityEngine.Color(b: 0F, /* brand */ r: 0F, g: 1F, a: 0.4F)',
  },
  {
    name: 'Unity Color32 rounds alpha to a byte',
    languageId: 'csharp',
    source: 'new UnityEngine.Color32(255, /* green */ 0, 0, 255)',
    afterPicker: 'new UnityEngine.Color32(0, /* green */ 255, 0, 128)',
    afterAlpha: 'new UnityEngine.Color32(0, /* green */ 255, 0, 103)',
    byteAlpha: true,
  },
  {
    name: 'Unity global named Color32 preserves argument order',
    languageId: 'csharp',
    source: 'new global::UnityEngine.Color32(a: 255, b: 0, r: 255, g: 0)',
    afterPicker: 'new global::UnityEngine.Color32(a: 128, b: 0, r: 0, g: 255)',
    afterAlpha: 'new global::UnityEngine.Color32(a: 103, b: 0, r: 0, g: 255)',
    byteAlpha: true,
  },
]

/**
 * Exercise registered picker and hover providers plus actual document edits
 * in both desktop and Web hosts, restoring settings even when a check fails.
 */
export async function assertNativeColorEditing(report: ReportProgress) {
  const config = workspace.getConfiguration(CONFIG_SECTION)
  const previousSettings = EDITING_SETTINGS.map(key => ({
    key,
    globalValue: config.inspect<boolean>(key)?.globalValue,
    effectiveValue: config.get<boolean>(key, false),
  }))

  try {
    for (const key of EDITING_SETTINGS) {
      await config.update(key, true, ConfigurationTarget.Global)
      await waitForConfigValue(key, true)
    }

    report('Native color decorators')
    await assertNativeDots(report)
    report('CSS and YAML reference hovers')
    await assertReferenceHover(
      'css.css',
      'var(--root-brand)',
      '--root-brand',
      '--named-red',
    )
    await assertReferenceHover(
      'tokens.yaml',
      '{palette.primary}',
      'palette.alias',
      'palette.primary',
    )

    for (const [index, fixture] of NATIVE_COLOR_FIXTURES.entries()) {
      for (const endOfLine of [EndOfLine.LF, EndOfLine.CRLF]) {
        report(
          `Fixture ${index + 1}/${NATIVE_COLOR_FIXTURES.length} (${endOfLine === EndOfLine.LF ? 'LF' : 'CRLF'}) ${fixture.name}`,
        )
        await assertNativeColorFixture(fixture, endOfLine)
      }
    }
  } finally {
    for (const { key, globalValue, effectiveValue } of previousSettings) {
      await config.update(key, globalValue, ConfigurationTarget.Global)
      await waitForConfigValue(key, effectiveValue)
    }
  }
}

/** Exercise live configuration changes on one unchanged document in both hosts. */
async function assertNativeDots(report: ReportProgress) {
  const config = workspace.getConfiguration(CONFIG_SECTION)
  const editor = workspace.getConfiguration('editor')
  const target = ConfigurationTarget.Workspace
  const marker = config.inspect<string>('markerType')?.workspaceValue
  const decorators = editor.inspect<boolean>('colorDecorators')?.workspaceValue
  const limit = editor.inspect<number>('colorDecoratorsLimit')?.workspaceValue
  const picker = config.inspect<boolean>('enableColorPicker')?.workspaceValue
  const document = await workspace.openTextDocument({
    language: 'plaintext',
    content: '#f00 #def #abc',
  })
  const uri = document.uri.toString()

  await window.showTextDocument(document)

  try {
    await editor.update('colorDecorators', true, target)
    await editor.update('colorDecoratorsLimit', 2, target)
    await config.update('markerType', 'dot-before', target)
    await waitForHighlightState(uri, 3, 1)
    const colors = await commands.executeCommand<ColorInformation[]>(
      'vscode.executeDocumentColorProvider',
      document.uri,
    )

    assertEqual(
      colors.length,
      3,
      'The UI limit must preserve all picker entries',
    )
    await editor.update('colorDecorators', false, target)
    await waitForHighlightState(uri, 3, 3)
    await config.update('markerType', 'dot-after', target)
    await editor.update('colorDecorators', true, target)
    await waitForHighlightState(uri, 3, 1)
    await editor.update('colorDecoratorsLimit', 3, target)
    await waitForHighlightState(uri, 3, 0)
    await assertPickerSettings(document)
    await assertRulerReuse(document)
    await assertCompetingProviders(document)
    await assertProviderChanges(document, report)
    report('Host color picker')
    await assertHostPickerUnchanged(document)
    await config.update('enableColorPicker', true, target)
    await waitForHighlightState(uri, 3, 0)
    const restored = await commands.executeCommand<ColorInformation[]>(
      'vscode.executeDocumentColorProvider',
      document.uri,
    )

    assertEqual(
      restored
        .map(entry => entry.range.start.character)
        .toSorted((a, b) => a - b)
        .join(','),
      '0,5,10',
      'Restore all native ranges after the external providers leave',
    )
  } finally {
    await config.update('enableColorPicker', picker, target)
    await config.update('markerType', marker, target)
    await editor.update('colorDecoratorsLimit', limit, target)
    await editor.update('colorDecorators', decorators, target)
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }
}

/** Two language providers compete with the wildcard picker for the same slots. */
async function assertCompetingProviders(document: TextDocument) {
  const editor = workspace.getConfiguration('editor')
  const uri = document.uri.toString()
  const provider = (start: number, end: number) =>
    languages.registerColorProvider('plaintext', {
      provideDocumentColors(doc) {
        return doc === document
          ? [
              new ColorInformation(
                new Range(0, start, 0, end),
                new Color(1, 0, 0, 1),
              ),
            ]
          : []
      },
      provideColorPresentations() {
        return []
      },
    })
  const other = provider(4, 5)
  const overlap = provider(0, 4)

  try {
    await editor.update(
      'colorDecoratorsLimit',
      3,
      ConfigurationTarget.Workspace,
    )
    await waitForHighlightState(uri, 3, 1)
    const config = workspace.getConfiguration(CONFIG_SECTION)

    await assertMergedSwatches(document)
    await config.update(
      'markerType',
      'background',
      ConfigurationTarget.Workspace,
    )
    await waitForHighlightState(uri, 3, 0)
    await assertMergedSwatches(document)
    await config.update(
      'markerType',
      'dot-after',
      ConfigurationTarget.Workspace,
    )
    await waitForHighlightState(uri, 3, 1)
    await editor.update(
      'colorDecoratorsLimit',
      4,
      ConfigurationTarget.Workspace,
    )
    await waitForHighlightState(uri, 3, 0)
    await workspace
      .getConfiguration(CONFIG_SECTION)
      .update('enableColorPicker', false, ConfigurationTarget.Workspace)
    await waitForHighlightState(uri, 3, 2)
  } finally {
    overlap.dispose()
    other.dispose()
  }
}

/** Check the embedded SVG against the native provider in both extension hosts. */
function assertColorPreview(markdown: string, color?: Color) {
  const encoded = markdown.match(
    /^!\[Color preview #[\da-f]+ at [\d.]+% opacity\]\(data:image\/svg\+xml;base64,(?<svg>[\w+/=]+)\)/iu,
  )?.groups?.svg

  assertCondition(
    encoded !== undefined && encoded !== '',
    'Expected an inline color preview with alternative text',
  )
  const [, table] = markdown.split('\n\n')
  const rows = table.split('\n')

  assertEqual(
    rows[0],
    '| Format&ensp; | Value | &nbsp;Actions&nbsp; |',
    'Hover table header',
  )
  assertEqual(rows[1], '| :--- | :--- | :---: |', 'Hover table alignment')

  for (const [index, format] of ['HEX', 'RGB', 'HSL', 'OKLCH'].entries()) {
    const row = rows[index + 2]

    assertCondition(
      row.startsWith(`| ${format} | `) &&
        row.includes(`| [![Copy ${format}](data:image/svg+xml;base64,`) &&
        row.includes(` "Copy ${format}")`),
      `Expected a ${format} row with a copy action`,
    )
  }

  const svg = atob(encoded)

  assertCondition(svg.startsWith('<svg '), 'Expected SVG image data')

  if (color) {
    const rgb = [color.red, color.green, color.blue]
      .map(channel => Math.round(channel * 255))
      .join(',')

    assertCondition(svg.includes(`fill="rgb(${rgb})"`), 'Preview RGB mismatch')
    const alpha = svg.match(/fill-opacity="(?<alpha>[\d.]+)"/u)?.groups?.alpha

    assertCondition(
      Math.abs(Number(alpha) - color.alpha) < 0.002,
      'Preview alpha mismatch',
    )
    assertEqual(
      svg.includes('url(#grid)'),
      color.alpha < 1,
      'Preview transparency grid',
    )
  }
}

/**
 * Verify the actual hover range, order, and source locations in both hosts.
 */
async function assertReferenceHover(
  file: string,
  expression: string,
  origin: string,
  target: string,
) {
  const folder = workspace.workspaceFolders?.[0]

  assertCondition(folder, 'Reference hovers require the playground workspace')
  const document = await workspace.openTextDocument(
    Uri.joinPath(folder.uri, file),
  )
  const text = document.getText()
  const offset = text.indexOf(expression)

  assertCondition(offset !== -1, `Missing ${expression} in ${file}`)
  const hovers = await commands.executeCommand<Hover[]>(
    'vscode.executeHoverProvider',
    document.uri,
    document.positionAt(offset + 1),
  )

  for (const hover of hovers) {
    for (const content of hover.contents) {
      const markdown =
        typeof content === 'string'
          ? content
          : 'language' in content
            ? ''
            : content.value
      const chain = markdown.split('**Reference chain**')[1]

      if (!chain) {
        continue
      }

      assertColorPreview(markdown)
      assertCondition(hover.range, 'Expected a reference range')
      assertEqual(
        document.getText(hover.range),
        expression,
        'Reference hover range',
      )
      const first = chain.indexOf(origin)

      assertCondition(
        first !== -1 && chain.indexOf(target) > first,
        `Unexpected reference chain in ${file}: ${chain}`,
      )
      const name = target.split('.').at(-1)
      const declarationOffset = text.indexOf(`${name}:`)

      assertCondition(
        declarationOffset !== -1,
        `Missing declaration of ${target}`,
      )
      const declaration = document.positionAt(declarationOffset)

      assertCondition(
        chain.includes(`${file}:${declaration.line + 1}`),
        'Expected definition line',
      )

      if (document.uri.scheme === 'file') {
        assertCondition(
          chain.includes(
            `#L${declaration.line + 1},${declaration.character + 1}`,
          ),
          'Expected a link to the definition name',
        )
      }

      return
    }
  }

  throw new Error(`Missing reference hover for ${expression} in ${file}`)
}

/**
 * Check exact source ranges, supported edits, and stale hover actions.
 */
async function assertNativeColorFixture(
  sourceFixture: NativeColorFixture,
  endOfLine: EndOfLine,
) {
  const newline = endOfLine === EndOfLine.CRLF ? '\r\n' : '\n'
  const normalizeLineEndings = (source: string) =>
    source.replaceAll(/\r?\n/gu, newline)
  const fixture: NativeColorFixture = {
    ...sourceFixture,
    name: `${sourceFixture.name} (${endOfLine === EndOfLine.CRLF ? 'CRLF' : 'LF'})`,
    source: normalizeLineEndings(sourceFixture.source),
    afterPicker: normalizeLineEndings(sourceFixture.afterPicker),
    afterAlpha: normalizeLineEndings(sourceFixture.afterAlpha),
    afterSourceAlpha:
      sourceFixture.afterSourceAlpha === undefined
        ? undefined
        : normalizeLineEndings(sourceFixture.afterSourceAlpha),
  }
  const isXml = fixture.languageId === 'xml'
  let declaration = 'val'

  if (fixture.languageId === 'swift') {
    declaration = 'let'
  } else if (fixture.languageId === 'java') {
    declaration = 'int'
  } else if (fixture.languageId === 'csharp') {
    declaration = 'var'
  }

  const prefix = normalizeLineEndings(
    isXml
      ? '<resources>\n  <!-- 前置 🎨 -->\n  <color name="brand">'
      : `// 前置 🎨\n${declaration} brand = `,
  )
  const suffix = normalizeLineEndings(
    isXml ? '</color>\n</resources>\n' : '; // keep this suffix\n',
  )
  // The Android resolver needs a resource path; an untitled URI stays editable
  // in the browser without depending on local disk or a filesystem mock.
  const document = isXml
    ? await workspace.openTextDocument(
        Uri.from({
          scheme: 'untitled',
          path: '/native-color-e2e/res/values/colors.xml',
        }),
      )
    : await workspace.openTextDocument({ language: fixture.languageId })

  await languages.setTextDocumentLanguage(document, fixture.languageId)
  const editor = await window.showTextDocument(document)

  try {
    await editor.edit(builder => builder.setEndOfLine(endOfLine))
    assertEqual(
      document.eol,
      endOfLine,
      `${fixture.name}: document line ending`,
    )
    assertEqual(document.languageId, fixture.languageId, fixture.name)
    assertCondition(
      await editor.edit(builder => {
        builder.insert(document.positionAt(0), prefix + fixture.source + suffix)
      }),
      `${fixture.name}: expected fixture insertion`,
    )
    const original = await assertDocumentColor(
      document,
      fixture.source,
      prefix.length,
      fixture.sourceColor ?? new Color(1, 0, 0, 1),
    )
    const staleAlphaPayload = await getAlphaDecrementPayload(
      document,
      original,
      fixture.genericEdits,
    )

    if (fixture.preservesPickerNoop === true) {
      const presentations = await commands.executeCommand<ColorPresentation[]>(
        'vscode.executeColorPresentationProvider',
        original.color,
        { uri: document.uri, range: original.range },
      )

      assertEqual(
        presentations.length,
        1,
        `${fixture.name}: no-op presentation`,
      )
      assertEqual(
        presentations[0].label,
        fixture.source,
        `${fixture.name}: no-op source precision`,
      )
    }

    if (
      fixture.afterSourceAlpha !== undefined &&
      fixture.afterSourceAlpha !== ''
    ) {
      await commands.executeCommand(ALPHA_COMMAND, staleAlphaPayload)
      assertEqual(
        document.getText(),
        prefix + fixture.afterSourceAlpha + suffix,
        `${fixture.name}: alpha edits the full original expression`,
      )
      const adjusted = await assertDocumentColor(
        document,
        fixture.afterSourceAlpha,
        prefix.length,
        new Color(
          original.color.red,
          original.color.green,
          original.color.blue,
          0.9,
        ),
      )

      assertCondition(
        await editor.edit(builder => {
          builder.replace(adjusted.range, fixture.source)
        }),
        `${fixture.name}: restore original expression for picker`,
      )
    }

    const pickerColor = fixture.pickerColor ?? new Color(0, 1, 0, 0.5)
    const presentations = await commands.executeCommand<ColorPresentation[]>(
      'vscode.executeColorPresentationProvider',
      pickerColor,
      { uri: document.uri, range: original.range },
    )

    assertEqual(
      presentations.length,
      fixture.genericEdits === true ? 4 : 1,
      `${fixture.name}: supported presentations`,
    )
    const presentation = presentations.find(
      item => item.label === fixture.afterPicker,
    )

    assertCondition(
      presentation,
      `${fixture.name}: expected picker presentation`,
    )
    assertCondition(
      presentation.textEdit,
      `${fixture.name}: expected text edit`,
    )
    assertCondition(
      presentation.textEdit.range.isEqual(original.range),
      `${fixture.name}: picker must replace the complete color expression`,
    )
    assertEqual(
      presentation.additionalTextEdits?.length ?? 0,
      0,
      `${fixture.name}: no edits outside the color`,
    )
    const edit = new WorkspaceEdit()

    edit.set(document.uri, [presentation.textEdit])
    assertCondition(await workspace.applyEdit(edit), fixture.name)
    const afterPicker = prefix + fixture.afterPicker + suffix

    assertEqual(document.getText(), afterPicker, fixture.name)

    await commands.executeCommand(ALPHA_COMMAND, staleAlphaPayload)
    assertEqual(document.getText(), afterPicker, `${fixture.name}: stale hover`)

    const picked = await assertDocumentColor(
      document,
      fixture.afterPicker,
      prefix.length,
      pickerColor,
    )
    const alphaPayload = await getAlphaDecrementPayload(
      document,
      picked,
      fixture.genericEdits,
    )

    await commands.executeCommand(ALPHA_COMMAND, alphaPayload)
    const afterAlpha = prefix + fixture.afterAlpha + suffix

    assertEqual(document.getText(), afterAlpha, fixture.name)
    await assertDocumentColor(
      document,
      fixture.afterAlpha,
      prefix.length,
      // A stored 50% byte is 128; subtracting 10% rounds 102.5 to 103.
      new Color(
        pickerColor.red,
        pickerColor.green,
        pickerColor.blue,
        fixture.byteAlpha === true ? 103 / 255 : pickerColor.alpha - 0.1,
      ),
    )

    await commands.executeCommand(ALPHA_COMMAND, alphaPayload)
    assertEqual(
      document.getText(),
      afterAlpha,
      `${fixture.name}: repeated hover`,
    )
  } finally {
    await window.showTextDocument(document)
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }
}

/**
 * Read native colors through VS Code and assert full UTF-16 source ranges and
 * normalized channels, allowing the documented byte-alpha rounding.
 */
async function assertDocumentColor(
  document: TextDocument,
  source: string,
  start: number,
  expected: Color,
): Promise<ColorInformation> {
  const colors = await commands.executeCommand<ColorInformation[]>(
    'vscode.executeDocumentColorProvider',
    document.uri,
  )

  assertEqual(colors.length, 1, `${source}: one document color`)
  const [color] = colors
  const expectedRange = new Range(
    document.positionAt(start),
    document.positionAt(start + source.length),
  )

  assertCondition(
    color.range.isEqual(expectedRange),
    `${source}: exact source range`,
  )
  assertEqual(
    document.getText(color.range),
    source,
    'Expected full source text',
  )

  for (const channel of ['red', 'green', 'blue', 'alpha'] as const) {
    assertCondition(
      Math.abs(color.color[channel] - expected[channel]) <=
        0.002 + Number.EPSILON,
      `${source}: ${channel} expected ${expected[channel]}, received ${color.color[channel]}`,
    )
  }

  return color
}

/**
 * Use the payload produced by the real hover provider, including source kind
 * and offset metadata, instead of manufacturing command arguments in tests.
 */
async function getAlphaDecrementPayload(
  document: TextDocument,
  color: ColorInformation,
  genericEdits = false,
): Promise<unknown> {
  const hovers = await commands.executeCommand<Hover[]>(
    'vscode.executeHoverProvider',
    document.uri,
    color.range.start,
  )

  for (const hover of hovers) {
    for (const content of hover.contents) {
      const markdown =
        typeof content === 'string'
          ? content
          : 'language' in content
            ? ''
            : content.value

      if (!markdown.includes('command:color-highlight.copyColorAsHex')) {
        continue
      }

      assertColorPreview(markdown, color.color)
      assertCondition(
        hover.range?.isEqual(color.range) === true,
        `Expected full hover range for ${document.getText(color.range)}; received ${JSON.stringify(hover.range)}, expected ${JSON.stringify(color.range)}`,
      )
      assertEqual(
        markdown.includes('command:color-highlight.replaceColorAs'),
        genericEdits,
        'Hover replacement actions must match the source edit mode',
      )
      const encoded = markdown.match(
        /command:color-highlight\.adjustColorAlpha\?(?<args>\S+) "Decrease opacity by 10 percentage points"\)/u,
      )?.groups?.args

      assertCondition(
        encoded !== undefined && encoded !== '',
        'Expected an alpha decrement command link',
      )
      const args: unknown = JSON.parse(decodeURIComponent(encoded))

      assertCondition(
        Array.isArray(args) && args.length === 1,
        'Expected one argument',
      )
      const payload: unknown = args[0]

      assertCondition(
        typeof payload === 'object' && payload !== null && 'delta' in payload,
        'Expected an alpha command payload',
      )
      assertEqual(payload.delta, -0.1, 'Expected alpha decrement')

      return payload
    }
  }

  throw new Error(`Missing native color hover for ${document.uri.toString()}`)
}
