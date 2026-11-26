// Import de CSS como string (Vite `?inline`), para o Shadow DOM.
declare module '*?inline' {
  const conteudo: string;
  export default conteudo;
}
