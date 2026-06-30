export const WGSL_KEYWORDS = [
  "alias",
  "break",
  "case",
  "const",
  "const_assert",
  "continue",
  "continuing",
  "default",
  "diagnostic",
  "discard",
  "else",
  "enable",
  "false",
  "fn",
  "for",
  "if",
  "let",
  "loop",
  "override",
  "return",
  "struct",
  "switch",
  "true",
  "var",
  "while",
  "bitcast",
  "requires",
] as const;

export const WGSL_TYPE_KEYWORDS = [
  "bool",
  "f16",
  "f32",
  "f64",
  "i32",
  "i64",
  "u32",
  "u64",
  "vec2",
  "vec3",
  "vec4",
  "mat2x2",
  "mat2x3",
  "mat2x4",
  "mat3x2",
  "mat3x3",
  "mat3x4",
  "mat4x2",
  "mat4x3",
  "mat4x4",
  "array",
  "atomic",
  "ptr",
  "sampler",
  "sampler_comparison",
  "texture_1d",
  "texture_2d",
  "texture_2d_array",
  "texture_3d",
  "texture_cube",
  "texture_cube_array",
  "texture_multisampled_2d",
  "texture_storage_1d",
  "texture_storage_2d",
  "texture_storage_2d_array",
  "texture_storage_3d",
  "texture_depth_2d",
  "texture_depth_2d_array",
  "texture_depth_cube",
  "texture_depth_cube_array",
  "texture_depth_multisampled_2d",
  "binding_array",
] as const;

export const WGSL_OPERATORS = {
  "||": { precedence: 1, associativity: "left", binary: true },
  "&&": { precedence: 2, associativity: "left", binary: true },
  "|": { precedence: 3, associativity: "left", binary: true, assignment: "|=" },
  "^": { precedence: 4, associativity: "left", binary: true, assignment: "^=" },
  "&": {
    precedence: 5,
    associativity: "left",
    binary: true,
    unary: true,
    assignment: "&=",
  },
  "==": { precedence: 6, associativity: "left", binary: true },
  "!=": { precedence: 6, associativity: "left", binary: true },
  "<": { precedence: 7, associativity: "left", binary: true },
  ">": {
    precedence: 7,
    associativity: "left",
    binary: true,
    templateClose: true,
  },
  "<=": { precedence: 7, associativity: "left", binary: true },
  ">=": {
    precedence: 7,
    associativity: "left",
    binary: true,
    templateClose: true,
  },
  "<<": {
    precedence: 8,
    associativity: "left",
    binary: true,
    assignment: "<<=",
  },
  ">>": {
    precedence: 8,
    associativity: "left",
    binary: true,
    assignment: ">>=",
    templateClose: true,
  },
  "+": { precedence: 9, associativity: "left", binary: true, assignment: "+=" },
  "-": {
    precedence: 9,
    associativity: "left",
    binary: true,
    unary: true,
    assignment: "-=",
  },
  "*": {
    precedence: 10,
    associativity: "left",
    binary: true,
    unary: true,
    assignment: "*=",
  },
  "/": {
    precedence: 10,
    associativity: "left",
    binary: true,
    assignment: "/=",
  },
  "%": {
    precedence: 10,
    associativity: "left",
    binary: true,
    assignment: "%=",
  },
  "!": { unary: true },
  "~": { unary: true },
  "=": { assignment: true },
  "+=": { assignment: true },
  "-=": { assignment: true },
  "*=": { assignment: true },
  "/=": { assignment: true },
  "%=": { assignment: true },
  "&=": { assignment: true },
  "|=": { assignment: true },
  "^=": { assignment: true },
  "<<=": { assignment: true },
  ">>=": { assignment: true, templateClose: true },
  "++": { update: true },
  "--": { update: true },
  "->": {},
  ".": {},
  ",": {},
  ":": {},
  ";": {},
  "@": {},
  "(": {},
  ")": {},
  "{": {},
  "}": {},
  "[": {},
  "]": {},
} as const;

export const WGSL_KEYWORD_SET = new Set<string>([
  ...WGSL_KEYWORDS,
  ...WGSL_TYPE_KEYWORDS,
]);
export const TYPE_KEYWORD_SET = new Set<string>(WGSL_TYPE_KEYWORDS);

export const OPERATOR_LEXEMES = Object.keys(WGSL_OPERATORS).sort(
  (a, b) => b.length - a.length,
);
export const PUNCTUATION = new Set([
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ",",
  ":",
  ";",
  ".",
  "@",
]);
export const ASSIGNMENT_OPERATORS = new Set(
  Object.entries(WGSL_OPERATORS)
    .filter(([, info]) => "assignment" in info && info.assignment === true)
    .map(([op]) => op),
);
export const UPDATE_OPERATORS = new Set(
  Object.entries(WGSL_OPERATORS)
    .filter(([, info]) => "update" in info && info.update === true)
    .map(([op]) => op),
);
export const UNARY_OPERATORS = new Set(
  Object.entries(WGSL_OPERATORS)
    .filter(([, info]) => "unary" in info && info.unary === true)
    .map(([op]) => op),
);
export const BINARY_PRECEDENCE = new Map(
  Object.entries(WGSL_OPERATORS)
    .filter(
      (entry): entry is [string, { readonly precedence: number }] =>
        "precedence" in entry[1] && typeof entry[1].precedence === "number",
    )
    .map(([op, info]) => [op, info.precedence]),
);
export const TEMPLATE_CLOSE_LEXEMES = new Set(
  Object.entries(WGSL_OPERATORS)
    .filter(
      ([, info]) => "templateClose" in info && info.templateClose === true,
    )
    .map(([op]) => op),
);
