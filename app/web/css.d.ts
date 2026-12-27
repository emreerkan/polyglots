// esbuild takes the styles a module imports and puts them in app.css. The
// typecheck has no loader for them, and needs to be told that they exist.
declare module '*.css'
