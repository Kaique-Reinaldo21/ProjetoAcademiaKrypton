export const eventoInicioMatricula = id => 'mat-' + id.replaceAll('-', '');
export const eventoFimMatricula = id => 'mat-ok:' + id.replaceAll('-', '');

export function concluirAuditoriaMatricula(tx, usuarioId, id) {
  return tx.auditoria_contas.updateMany({
    where: { usuario_id: usuarioId, evento: eventoInicioMatricula(id) },
    data: { evento: eventoFimMatricula(id) },
  });
}
