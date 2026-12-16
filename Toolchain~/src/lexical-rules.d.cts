declare const rules: {
  nameStart: string
  namePart: string
  identifier: string
  codeAliases: Record<string, string>
  digit: RegExp
  halfwidthNumber(value: string): string
  typeTestNames: readonly string[]
  containerNames: readonly string[]
  followsTypeTest(text: string, end?: number): boolean
}
export = rules
