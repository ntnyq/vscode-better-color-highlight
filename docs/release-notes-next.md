# Next release notes

Changes since [v0.11.0](releases/v0.11.0.md).

## Color detection

- Recognize CSS `var()` calls regardless of function name casing, including
  aliases, nested fallbacks and relative colors. Custom property names remain
  case-sensitive, so `VAR(--Brand)` and `var(--brand)` can resolve to different
  colors.
- Reduce repeated parsing when detecting CSS color functions, custom properties
  and Tailwind theme colors.

## Publishing

- Publish the VSIX tested in GitHub Actions to Visual Studio Marketplace using
  OIDC Trusted Publishing. The workflow creates the GitHub release after the
  Marketplace upload succeeds.
