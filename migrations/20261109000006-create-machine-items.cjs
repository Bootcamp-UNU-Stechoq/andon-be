'use strict';

// Item yang boleh diproduksi di sebuah mesin (tabel acuan ke-10 di modul P5).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable('machine_items', {
        machine_id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          references: { model: 'machines', key: 'id' },
          onDelete: 'CASCADE',
        },
        item_id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          references: { model: 'items', key: 'id' },
          onDelete: 'RESTRICT',
        },
      }, { transaction });

      // Basis data yang sudah berisi: pasangan mesin–item diambil dari work order
      // yang ada. Pada basis data baru tabel work_orders masih kosong, jadi
      // isinya datang dari seeder.
      await queryInterface.sequelize.query(
        'INSERT INTO machine_items (machine_id, item_id) SELECT DISTINCT machine_id, item_id FROM work_orders',
        { transaction },
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('machine_items');
  },
};
