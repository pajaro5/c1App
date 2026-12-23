// El YAML de C-01 se importa como texto crudo en el bundle del servidor (Vite `?raw`).
declare module '*.yaml?raw' {
	const content: string;
	export default content;
}
