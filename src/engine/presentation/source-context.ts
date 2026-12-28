import { isNonEmptyString } from '../../shared/guards'

/**
 * Resource XML paths where HEX alpha precedes RGB, including qualifiers.
 */
const ANDROID_RESOURCE_PATH_REGEX =
  /\/res\/(?:color|drawable|mipmap|values)(?:-[^/]+)?\/[^/?#]+\.xml(?:[?#]|$)/iu

/**
 * Whether a document is an Android XML resource with alpha-first HEX colors.
 *
 * @param languageId - Document language identifier.
 * @param filePath - Optional slash-separated path or URI of the XML file.
 * @returns True for XML in a supported Android resource directory.
 */
export function isAndroidResourceXml(
  languageId: string,
  filePath?: string,
): boolean {
  return (
    languageId === 'xml' &&
    isNonEmptyString(filePath) &&
    ANDROID_RESOURCE_PATH_REGEX.test(filePath)
  )
}
