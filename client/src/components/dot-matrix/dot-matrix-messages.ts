export type DotMatrixMessages = Readonly<{
  loading: string;
  success: string;
  failure: string;
}>;

export const dotMatrixMessages: DotMatrixMessages = {
  loading: "Loading",
  success: "Done",
  failure: "Something went wrong",
};
