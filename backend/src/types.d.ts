// pdf-parse@1.1.1 未自带类型声明（仅此一个用途：buffer -> { text, numpages }）
declare module 'pdf-parse' {
  const pdfParse: (data: Buffer | Uint8Array) => Promise<{ numpages: number; numrender: number; info: unknown; metadata: unknown; text: string; version: string }>;
  export default pdfParse;
}
