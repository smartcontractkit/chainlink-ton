// Replaces @types/node for the packages' type check (see ../tsconfig.json). Dependencies such as
// @ton/core reference the `node` type library, which would otherwise put every Node global and
// built-in module in scope for code that has to run in browsers.
//
// The one global the packages may use is `Buffer.from(string, encoding)`: the @ton/core API is
// typed in terms of Buffer, so every consumer already provides it.
declare const Buffer: {
  from(data: string, encoding: "hex" | "base64"): Uint8Array;
};
