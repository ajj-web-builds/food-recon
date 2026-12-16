// Type shim for the exceljs browser bundle (same API as the main package).
declare module "exceljs/dist/exceljs.bare.min.js" {
  import ExcelJS from "exceljs";
  export default ExcelJS;
}
