import { furniture } from "./furniture-meshes.mjs";
import { generateStaticProps } from "./generate-static-prop-glbs.mjs";

// 保留单件导出命令，与家具批量导出共用八仙桌网格和预览。
await generateStaticProps(furniture.filter(({ id }) => id === "wooden-square-table"));
