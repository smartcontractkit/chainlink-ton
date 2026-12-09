// Published packages are consumed from source inside this workspace (see tsconfig `paths`). Every
// jest config of this project uses this mapper, `<rootDir>` being `contracts/`.
//
// It is plain CommonJS because jest loads its TypeScript config files as ES modules on recent Node,
// which cannot resolve an extensionless import of a `.ts` file.
module.exports = {
  // The packages write the extension Node ESM needs on their relative imports (`./x.js`), and the
  // file is `x.ts`.
  '^(\\.{1,2}/.*)\\.js$': '$1',
  '^@chainlink/(ton(?:-[a-z]+)*-contracts)$': '<rootDir>/../packages/$1/src/index',
  '^@chainlink/(ton(?:-[a-z]+)*-contracts)/(.*)$': '<rootDir>/../packages/$1/src/$2',
}
