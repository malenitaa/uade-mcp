// webcampus_section: reads any informational section of the WebCampus menu (page or PDF).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Permission } from '../auth/permissions.js';
import { cache, TTL } from '../cache/cache.js';
import { buscarCarrera, buscarOnline, montosFaltantes, parseAranceles, versionOnline } from '../sources/webcampus/aranceles.js';
import { WebCampus } from '../sources/webcampus/index.js';
import { fragmentos } from '../sources/docs/fragmentos.js';
import { falloGuia, recortarSeccion, SECCIONES, Secciones, type Seccion, type TextoSeccion } from '../sources/webcampus/secciones.js';
import { UNTRUSTED_NOTE } from '../untrusted.js';
import { CON_IMAGENES, READ_ONLY, run } from './common.js';
import { ErrorDeUso } from '../error-de-uso.js';

export function registerSeccionesTools(server: McpServer, granted: ReadonlySet<Permission>, sec = new Secciones(), wc = new WebCampus()): void {
  const nombres = Object.keys(SECCIONES) as [Seccion, ...Seccion[]];

  server.registerTool(
    'uade_tuition',
    {
      title: 'Official tuition fees per degree and shift',
      description:
        'Official UADE fee table (PDF linked from WebCampus > Aranceles): for a degree, per shift (mañana/tarde/noche), the semester enrollment fee (matrícula), the reference monthly fee for 5 subjects and the monthly fee per individual subject, plus admission fee and validity date. No degree: the student\'s own degree. Online degrees (ONLINE, plan code starting with V) have their own fee, which this table does not carry: carreras comes empty and arancelOnline says where to read it; never give the on-campus amounts as the online fee. Use it for any "cuánto sale / cuota / arancel / matrícula" question; webcampus_account_balance shows what this student is actually charged.',
      inputSchema: { degree: z.string().min(3).max(80).optional().describe('part of the degree name, e.g. "ingeniería informática"; add "costa" for Campus Costa Argentina') },
      annotations: READ_ONLY,
    },
    ({ degree }) =>
      run(granted, 'webcampus.leer', async () => {
        // Clave nueva (v3): lo guardado antes tenía montos de una tabla en el lugar de otra.
        const { value: a, actualizado } = await cache.get('aranceles:tabla:v3', TTL.semana, async () => {
          const { fuente, texto } = await sec.textoCompleto('aranceles_pdf');
          return { fuente, ...parseAranceles(texto) };
        });
        let consulta = degree;
        let propia: string | undefined;
        let planConV = false;
        if (!consulta) {
          const carreras = (await cache.get('carreras', TTL.dia, () => wc.carreras())).value;
          const mia = carreras.find((c) => /activa/i.test(c.estado)) ?? carreras[0];
          propia = mia?.carrera;
          if (!propia) throw new Error('No pude saber tu carrera; pasá degree.');
          consulta = propia;
          planConV = mia!.plan.startsWith('V');
        }
        // Una carrera online tiene su propio arancel, que la tabla por turno no trae: nunca se
        // contesta con los montos de la versión presencial como si fueran los de la online.
        const pideOnline = planConV || /\bonline\b/i.test(consulta);
        const encontradas = pideOnline ? [] : buscarCarrera(a, consulta);
        // Sin presencial que mostrar, las filas online parecidas (candidatas); con presencial, solo su versión online.
        const online = encontradas.length ? [...new Set(encontradas.flatMap((c) => versionOnline(a, c) ?? []))] : buscarOnline(a, consulta);
        if (!encontradas.length && !online.length && !pideOnline) {
          const enCosta = buscarCarrera(a, consulta, 5, true).map((c) => `${c.codigo} ${c.carrera}`).join('; ');
          throw new ErrorDeUso(`No encontré "${consulta}" en la tabla de aranceles (${a.carreras.length} carreras)${enCosta ? ` de Buenos Aires. En Costa Argentina está: ${enCosta}. Para ver esos montos, sumá "costa" en degree` : ''}.`);
        }
        const filas = online.map((o) => `${o.codigo} ${o.carrera}`).join('; ');
        const dondeVerlo = 'Está en el PDF oficial: webcampus_section con section aranceles_pdf y query "online".';
        const arancelOnline = !encontradas.length
          ? `No tengo el arancel de ${propia ? 'tu carrera, que es online' : 'la carrera online'}${filas ? ` (en el PDF: ${filas})` : ''}: el PDF lo publica con un valor aparte, que esta tabla por turno no trae. Los montos de la versión presencial son otros: no los uses. ${dondeVerlo}`
          : online.length
            ? `Los montos de acá son de la versión presencial. La versión online (${filas}) tiene otro arancel, que esta tabla no trae. ${dondeVerlo}`
            : undefined;
        const faltan = encontradas.flatMap((c) => {
          const nombres = montosFaltantes(c);
          return nombres.length ? `${c.codigo} ${c.carrera}: ${nombres.join(' y ')}` : [];
        });
        const montosQueFaltan = faltan.length ? `No encontré en el PDF estos montos: ${faltan.join('; ')}. No los calcules a partir de los otros. El PDF oficial se lee con webcampus_section, section aranceles_pdf.` : undefined;
        const { carreras: _todas, online: _online, ...resto } = a;
        return { actualizado, ...resto, consulta: propia ? `tu carrera: ${propia}` : consulta, carreras: encontradas, montosQueFaltan, arancelOnline, aviso: UNTRUSTED_NOTE };
      }),
  );
  server.registerTool(
    'webcampus_section',
    {
      title: 'WebCampus section',
      description: 'Text of an informational WebCampus section (page or official PDF, plus the PDF guides it links; a PDF without readable text, such as emergencias, comes back as page images: read them). normativa_academica = official academic rules (attendance %, regularity, exams, failed exams limits, deadlines): use it for any rules question. aranceles_pdf = official fee amounts per degree and shift. admision_sia = admission exam (SIA), English level (ENI), Spanish (ENE) and the admission guide. Also Wi-Fi setup per OS, fees and payment methods, MRI, rules, student guide, scholarships and AYUES workshops, minors, electives, honors, invoices, building entries, codes of conduct… Pass query (e.g. "macOS") to get only the relevant passages.',
      inputSchema: { section: z.enum(nombres), query: z.string().min(3).max(80).optional() },
      annotations: READ_ONLY,
    },
    ({ section, query }) =>
      run(granted, 'webcampus.leer', async () => {
        // Clave nueva (v3): la copia local de antes guardaba el texto ya recortado a 8.000 caracteres y
        // query buscaba sobre ese recorte. Ahora se guarda entero y se recorta recién al mostrar.
        // Si alguna guía enlazada falló, se guarda por poco tiempo: la próxima consulta la vuelve a intentar.
        const { value: d, actualizado } = await cache.get(`seccion:v3:${section}`, TTL.semana, () => sec.consultar(section, undefined, true), (s) => ('texto' in s && falloGuia(s) ? TTL.fallo : TTL.semana));
        if (!query) {
          const { imagenes, ...resto } = recortarSeccion(d as TextoSeccion);
          return { actualizado, aviso: UNTRUSTED_NOTE, ...resto, [CON_IMAGENES]: imagenes };
        }
        const texto = 'texto' in d ? d.texto : '';
        const f = fragmentos(texto, query);
        // Lo que está en imágenes no se puede buscar: van igual, para que el modelo lo busque ahí.
        const imagenes = d.imagenes ?? [];
        const enImagenes = imagenes.length ? `Además van ${imagenes.length} ${imagenes.length > 1 ? 'imágenes' : 'imagen'} de PDFs sin texto legible: buscá "${query}" ahí.` : undefined;
        return { actualizado, aviso: UNTRUSTED_NOTE, seccion: section, fuente: d.fuente, fragmentos: f.length ? f : [`No aparece "${query}" en el texto de esta sección.`], enImagenes, [CON_IMAGENES]: imagenes };
      }),
  );
}
