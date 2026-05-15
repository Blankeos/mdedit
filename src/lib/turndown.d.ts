declare module "turndown" {
  interface TurndownOptions {
    headingStyle?: "setext" | "atx"
    hr?: string
    bulletListMarker?: "-" | "*" | "+"
    codeBlockStyle?: "indented" | "fenced"
    fence?: "```" | "~~~"
    emDelimiter?: "_" | "*"
    strongDelimiter?: "__" | "**"
    linkStyle?: "inlined" | "referenced"
    linkReferenceStyle?: "full" | "collapsed" | "shortcut"
    preformattedCode?: boolean
  }

  class TurndownService {
    constructor(options?: TurndownOptions)
    turndown(html: string | HTMLElement): string
    addRule(key: string, rule: Rule): void
    keep(filter: string | string[] | ((node: HTMLElement) => boolean)): void
    remove(filter: string | string[] | ((node: HTMLElement) => boolean)): void
    use(plugins: Plugin | Plugin[]): void
    escape(str: string): string
  }

  interface Rule {
    filter: string | string[] | ((node: HTMLElement, options: TurndownOptions) => boolean)
    replacement: (content: string, node: HTMLElement, options: TurndownOptions) => string
  }

  type Plugin = (service: TurndownService) => void

  export default TurndownService
}
