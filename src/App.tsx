import { Route, Routes } from 'react-router-dom'

function Home() {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-semibold">Orders</h1>
      <p className="mt-2 text-gray-600">Coming soon.</p>
    </main>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
    </Routes>
  )
}
