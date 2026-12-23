// Compiles the server and the web page into one executable: dist/solidcraft-configurator
import tailwind from "bun-plugin-tailwind";

const result = await Bun.build({
  entrypoints: ["src/index.ts"],
  plugins: [tailwind],
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  compile: {
    outfile: "dist/solidcraft-configurator",
    // The binary must not pick up settings from whatever folder it is started in.
    autoloadDotenv: false,
    autoloadBunfig: false,
  },
});

if (!result.success) throw new AggregateError(result.logs, "build failed");
console.log("dist/solidcraft-configurator");
