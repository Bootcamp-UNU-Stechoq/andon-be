// seeders/20261109065225-demo-data.js - ES6 Modules
import bcrypt from 'bcryptjs';

export const up = async (queryInterface, Sequelize) => {
  const hashedPassword = await bcrypt.hash('password123', 10);

  await queryInterface.bulkInsert('users', [{
    id: '550e8400-e29b-41d4-a716-446655440000',
    username: 'demouser',
    email: 'demo@example.com',
    password: hashedPassword,
    full_name: 'Demo User',
    role: 'user',
    created_at: new Date(),
    updated_at: new Date()
  }], {});

  await queryInterface.bulkInsert('products', [{
    id: '550e8400-e29b-41d4-a716-446655440001',
    sku: 'SAMPLE-001',
    name: 'Sample Product',
    price: 99000,
    description: 'This is a sample seeded product',
    stock: 50,
    category: 'Sample',
    image_url: 'https://example.com/sample.jpg',
    user_id: '550e8400-e29b-41d4-a716-446655440000',
    created_at: new Date(),
    updated_at: new Date()
  }], {});
};

export const down = async (queryInterface, Sequelize) => {
  await queryInterface.bulkDelete('products', { id: '550e8400-e29b-41d4-a716-446655440001' }, {});
  await queryInterface.bulkDelete('users', { id: '550e8400-e29b-41d4-a716-446655440000' }, {});
};
