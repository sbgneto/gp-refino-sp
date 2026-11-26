/**
 * Converte uma string para um formato de slug amigável para URL.
 * Ex: "Setor Modelo/A" -> "setor-modelo-a"
 */
export const slugify = (text: string): string => {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .normalize('NFD') // Decompõe caracteres acentuados
    .replace(/[\u0300-\u036f]/g, '') // Remove acentos
    .replace(/[/\\_]/g, '-') // Substitui barras e underscores por hífens
    .replace(/\s+/g, '-') // Substitui espaços por hífens
    .replace(/[^\w-]+/g, '') // Remove caracteres não alfanuméricos exceto hífens
    .replace(/--+/g, '-') // Remove hífens múltiplos
    .replace(/^-+/, '') // Remove hífens no início
    .replace(/-+$/, ''); // Remove hífens no final
};
